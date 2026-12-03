import { EventEmitter } from "events";
import { UserIdentityInfo, UserTokenType } from "node-opcua";
import { SpinalOPCUADiscoverModel, OPCUA_ORGAN_STATES, OPCUA_ORGAN_USER_CHOICE, IServer } from "spinal-model-opcua";

import { IDiscoverGateway } from "../interfaces/IDiscoverGateway";
import { IOPCNode } from "../interfaces/OPCNode";
import { ITreeOption } from "../interfaces/ITreeOption";

import { _transformTreeToGraphRecursively, createExistingDeviceIndex, getNodeAlreadyCreated } from "../utils/transformTreeToGraph";
import { getServerUrl, getVariablesList } from "../utils/Functions";
import { getOrGenNetworkNode } from "../utils/addNetworkToGraph";
import OPCUAService, { OPCUAConnectionError } from "../utils/OPCUAService";
import discoveringStore from "../utils/discoveringProcessStore";
import { discoverIsCancelled, executeConcurrently, getConfig, getDiscoveryCacheKey, getNodeKey, normalizePath } from "../utils/utils";
import { SpinalQueuing } from "../utils/SpinalQueuing";
import { SpinalContext, SpinalNode } from "spinal-env-viewer-graph-service";
import OPCUAFactory from "../utils/OPCUAFactory";
import spinalLog from "../utils/displayLog";

// import * as testJSON from "./test.json";

const userIdentity: UserIdentityInfo = { type: UserTokenType.Anonymous };

interface IDiscoveryPlan {
	gateway: spinal.Model;
	server: IDiscoverGateway;
	url: string;
	rootPath: string;
	coveredGateways: spinal.Model[];
}

class SpinalDiscover extends EventEmitter {
	private _discoverQueue: SpinalQueuing = new SpinalQueuing();
	private _isProcess: boolean = false;

	constructor() {
		super();
		this.listenEvent();
	}

	private listenEvent() {
		this._discoverQueue.on("start", () => {
			if (!this._isProcess) {
				this._isProcess = true;
				this._discoverNext();
			}
		});

		this.on("next", () => {
			this._discoverNext();
		});
	}

	public addToQueue(model: SpinalOPCUADiscoverModel) {
		this._discoverQueue.addToQueue(model);
	}

	private async _discoverNext() {
		if (!this._discoverQueue.isEmpty()) {
			const model: SpinalOPCUADiscoverModel = this._discoverQueue.dequeue();
			await this._bindDiscoverModel(model);
			model.changeState(OPCUA_ORGAN_STATES.discovering);

			this.emit("next");
		} else {
			this._isProcess = false;
		}
	}

	private _bindDiscoverModel(model: SpinalOPCUADiscoverModel) {
		const processBind = model.state.bind(async () => {
			const state = model.state.get();
			switch (state) {
				case OPCUA_ORGAN_STATES.discovering:
					await this._discoverDevices(model);
					break;
				case OPCUA_ORGAN_STATES.readyToCreate:
					this._createNetworkTreeInGraph(model);
					break;
				case OPCUA_ORGAN_STATES.error:
				case OPCUA_ORGAN_STATES.timeout:
					break;
			}
		});
	}

	private async _discoverDevices(model: SpinalOPCUADiscoverModel) {
		try {
			const { failedServers, discovered, connectionFailed } = await this._fetchServerDiscovery(model);

			const retryConnectionFailed = await this._retryFailedServerDiscovery(failedServers, model, discovered);

			if (discoverIsCancelled(model)) return;

			if (discovered.length === 0 && (connectionFailed || retryConnectionFailed)) {
				model.changeState(OPCUA_ORGAN_STATES.timeout);
				return;
			}

			if (discovered.length === 0) throw "No Device found";

			await model.setTreeDiscovered({ nodeId: "root", displayName: "Root", children: discovered });
			spinalLog.log(`${model.network?.name?.get()} discovered !!`);
			model.changeState(OPCUA_ORGAN_STATES.discovered);
			return discovered;
		} catch (error) {
			console.error(error);
			model.changeState(OPCUA_ORGAN_STATES.error);
		}
	}

	private async _retryFailedServerDiscovery(failedPlans: IDiscoveryPlan[], model: SpinalOPCUADiscoverModel, discovered: IOPCNode[]): Promise<boolean> {
		let connectionFailed = false;
		await executeConcurrently(failedPlans, async (plan) => {
			if (discoverIsCancelled(model)) return;

			try {
				const tree = await this._discoverDevice(plan.gateway, model, plan.rootPath);
				if (!tree) throw new Error("No tree discovered");

				discovered.push(tree);
				this._incrementProgress(model.progress.finished, plan.coveredGateways.length);
			} catch (error) {
				if (error instanceof OPCUAConnectionError) connectionFailed = true;
				spinalLog.warn(`[${plan.url}] discovery retry failed for ${plan.rootPath}: "${error instanceof Error ? error.message : String(error)}"`);
				this._incrementProgress(model.progress.failed, plan.coveredGateways.length);
			}
		}, 3);
		return connectionFailed;
	}

	private async _fetchServerDiscovery(model: SpinalOPCUADiscoverModel) {
		const servers = model.network.gateways;
		const serverArr: spinal.Model[] = Array.from(servers as ArrayLike<spinal.Model>);
		const plans = this._buildDiscoveryPlans(serverArr);
		const discovered: IOPCNode[] = [];

		const promises = plans.map(async (plan) => {
			const tree = await this._discoverDevice(plan.gateway, model, plan.rootPath);
			if (!tree) throw new Error("No tree discovered");
			this._incrementProgress(model.progress.finished, plan.coveredGateways.length);
			return tree;
		});

		const parallelResults = await Promise.allSettled(promises);
		const failedPlans: IDiscoveryPlan[] = [];
		let connectionFailed = false;

		for (let index = 0; index < parallelResults.length; index++) {
			const result = parallelResults[index];
			const plan = plans[index];
			if (result.status === "fulfilled") {
				discovered.push(result.value);
			} else if (result.reason instanceof OPCUAConnectionError) {
				connectionFailed = true;
				spinalLog.warn(`[${plan.url}] connection failed for ${plan.rootPath}; skipping retry: "${result.reason.message}"`);
				this._incrementProgress(model.progress.failed, plan.coveredGateways.length);
			} else {
				failedPlans.push(plan);
				spinalLog.warn(`[${plan.url}] discovery failed for ${plan.rootPath}, will retry: "${result.reason instanceof Error ? result.reason.message : String(result.reason)}"`);
			}
		}
		return { failedServers: failedPlans, discovered, connectionFailed };
	}

	private async _discoverDevice(gateway: spinal.Model, model: SpinalOPCUADiscoverModel, rootPath?: string) {
		const server: IDiscoverGateway = gateway.get();
		const discoverResult = await this._getOPCUATree(server, model, rootPath);
		if (!discoverResult) return;

		return discoverResult.tree;
	}

	private _buildDiscoveryPlans(gateways: spinal.Model[]): IDiscoveryPlan[] {
		const requests = gateways.map((gateway) => {
			const server = gateway.get() as IDiscoverGateway;
			return {
				gateway,
				server,
				url: getServerUrl(server),
				rootPath: this._getRootPath(server),
			};
		});

		requests.sort((a, b) => this._getPathParts(a.rootPath).length - this._getPathParts(b.rootPath).length);
		const plans: IDiscoveryPlan[] = [];

		for (const request of requests) {
			const coveringPlan = plans.find((plan) => plan.url === request.url && this._pathContains(plan.rootPath, request.rootPath));
			if (coveringPlan) {
				coveringPlan.coveredGateways.push(request.gateway);
				spinalLog.log(`[${request.url}] ${request.rootPath} is already covered by ${coveringPlan.rootPath}; duplicate traversal skipped`);
				continue;
			}

			plans.push({ ...request, coveredGateways: [request.gateway] });
		}

		return plans;
	}

	private _getRootPath(server: IDiscoverGateway): string {
		const entryPoint = normalizePath(`/${server.entryPoint || "Objects"}`);
		const parts = this._getPathParts(entryPoint);
		if (parts.length === 0) return "/Objects";

		const configuredDepth = server.depth == null || server.depth === "" ? -1 : Number(server.depth);
		const requestedIndex = Number.isFinite(configuredDepth) ? Math.trunc(configuredDepth) : -1;
		const rootIndex = requestedIndex === -1 ? parts.length - 1 : requestedIndex;

		if (rootIndex < 0 || rootIndex >= parts.length) {
			spinalLog.warn(`[${getServerUrl(server)}] invalid depth ${server.depth}; using the last path segment`);
			return `/${parts.join("/")}`;
		}

		return `/${parts.slice(0, rootIndex + 1).join("/")}`;
	}

	private _getPathParts(path: string): string[] {
		return normalizePath(path).split("/").filter(Boolean);
	}

	private _pathContains(parentPath: string, childPath: string): boolean {
		const parent = normalizePath(parentPath);
		const child = normalizePath(childPath);
		return child === parent || child.startsWith(`${parent}/`);
	}

	private _incrementProgress(counter: { get(): number; set(value: number): void }, amount: number): void {
		counter.set(counter.get() + amount);
	}

	private askToContinueDiscovery(model: SpinalOPCUADiscoverModel): Promise<boolean> {
		return new Promise((resolve, reject) => {
			try {
				model.changeChoice(OPCUA_ORGAN_USER_CHOICE.noChoice);

				let proccessId = model.askResponse.bind(() => {
					const res = model.askResponse.get();
					if (![OPCUA_ORGAN_USER_CHOICE.yes, OPCUA_ORGAN_USER_CHOICE.no].includes(res)) return;

					const choice = model.askResponse.get() === OPCUA_ORGAN_USER_CHOICE.yes;
					model.ask.set(false);
					model.askResponse.unbind(proccessId);
					resolve(choice);
				}, false);

				model.ask.set(true);
				model.changeState(OPCUA_ORGAN_STATES.pending);
			} catch (error) {
				reject(error);
			}
		});
	}

	// tryTree2 is used to try the second method to get the tree if the first one failed
	// private async _getOPCUATree(model: SpinalOPCUADiscoverModel, useLastResult: boolean, tryTree2: boolean = true) {
	private async _getOPCUATree(server: IDiscoverGateway, model: SpinalOPCUADiscoverModel, rootPath?: string) {
		const _url = getServerUrl(server);
		const entryPointPath = rootPath || this._getRootPath(server);
		const discoveryCacheKey = getDiscoveryCacheKey(_url, entryPointPath);

		let useLastResult = server?.useLastResult || false;
		if (useLastResult && !discoveringStore.fileExist(discoveryCacheKey)) useLastResult = false;

		spinalLog.log("discovering", server.address, useLastResult ? "using last result" : "starting from scratch");

		const opcuaService: OPCUAService = OPCUAFactory.getOPCUAInstance(_url, model);

		const options: ITreeOption = { useLastResult, useBroadCast: true, entryPointPath, connectionTimeoutMs: this._getDiscoveryConnectionTimeout() };
		return opcuaService
			.getTree(options)
			.then(async (result) => {
				if (!result || !result.tree || !result.tree.children) throw new Error("No tree discovered");

				result.tree.server = server;

				return result;
			})
			.catch(async (err) => {
				spinalLog.log(`[${server.address}] discovery failed !! reason: "${err instanceof Error ? err.message : String(err)}"`);
				throw err;
				// model.changeState(OPCUA_ORGAN_STATES.error);
			})
			.finally(async () => {
				// Disable disconnect to keep the connection alive for future operations
				// await opcuaService.disconnect();
			});
	}

	private _getDiscoveryConnectionTimeout(): number {
		const configuredTimeout = Number(process.env.OPCUA_DISCOVERY_CONNECTION_TIMEOUT_MS);
		return Number.isFinite(configuredTimeout) && configuredTimeout > 0 ? configuredTimeout : 30_000;
	}

	private async _createNetworkTreeInGraph(model: SpinalOPCUADiscoverModel) {
		try {
			spinalLog.log("creating networkTree");
			const { protocol, host, port } = getConfig();
			const hubPath = `${protocol}://${host}:${port}`;
			const treeToCreate = await model.getTreeToCreate(hubPath);

			const context = await model.getContext();
			const { network, organ } = await getOrGenNetworkNode(model, context);

			const dataObject = await this._getDataByGateway(treeToCreate.children, context, network);

			for (const nodeTocreate of treeToCreate.children) {
				const serverKey = nodeTocreate.server ? getServerUrl(nodeTocreate.server) : "";
				const gatewayData = dataObject[serverKey] || [];
				if (!gatewayData || gatewayData.length <= 0) continue;

				const deviceData = gatewayData.find((el: { node: IOPCNode }) => {
					const key = getNodeKey(nodeTocreate);
					return normalizePath(el.node.path || "") === key || el?.node?.nodeId?.toString() === key;
				});

				if (!deviceData) continue;

				await _transformTreeToGraphRecursively(context, nodeTocreate, deviceData.nodesAlreadyCreated, network, deviceData.values);
			}

			await model.changeState(OPCUA_ORGAN_STATES.created);
			spinalLog.log("network", network.getName().get(), "created !!");
		} catch (error) {
			spinalLog.error(error);
			model.changeState(OPCUA_ORGAN_STATES.error);
		}
	}

	private async _getDataByGateway(nodes: IOPCNode[], context: SpinalContext, network: SpinalNode) {
		const existingDeviceIndex = createExistingDeviceIndex(await network.getChildrenInContext(context));
		const records = nodes
			.filter((node): node is IOPCNode & { server: NonNullable<IOPCNode["server"]> } => !!node.server)
			.map((node) => ({
				node,
				variables: getVariablesList(node),
				url: getServerUrl(node.server),
			}));

		const preparedRecords = await executeConcurrently(
			records,
			async (record) => ({
				...record,
				nodesAlreadyCreated: await getNodeAlreadyCreated(context, network, record.node, existingDeviceIndex),
			}),
			5,
		);
		const recordsByGateway = new Map<string, typeof preparedRecords>();

		for (const record of preparedRecords) {
			const gatewayRecords = recordsByGateway.get(record.url) || [];
			gatewayRecords.push(record);
			recordsByGateway.set(record.url, gatewayRecords);
		}

		const gatewayRequests = Array.from(recordsByGateway.entries()).map(([url, gatewayRecords]) => {
			const variablesByKey = new Map<string, IOPCNode>();
			for (const record of gatewayRecords) {
				for (const variable of record.variables) {
					variablesByKey.set(getNodeKey(variable), variable);
				}
			}

			return { url, records: gatewayRecords, variables: Array.from(variablesByKey.values()) };
		});

		const gatewayResults = await executeConcurrently(
			gatewayRequests,
			async ({ url, records: gatewayRecords, variables }) => {
				const values = await this._getVariablesValues(url, variables);
				return {
					url,
					data: gatewayRecords.map((record) => ({ ...record, values })),
				};
			},
			4,
		);

		const result: { [key: string]: any } = {};
		for (const gatewayResult of gatewayResults) result[gatewayResult.url] = gatewayResult.data;
		return result;
	}

	private async _getVariablesValues(url: string, variables: IOPCNode[]): Promise<{ [key: string]: { dataType: string; value: any } }> {
		const opcuaService: OPCUAService = OPCUAFactory.getOPCUAInstance(url);

		return opcuaService
			.readNodeValue(variables)
			.then((result) => {
				const obj: { [key: string]: { dataType: string; value: any } } = {};

				for (let index = 0; index < result.length; index++) {
					const value = result[index];
					if (value === null) continue;

					const variable = variables[index];
					const key = getNodeKey(variable);
					obj[key] = value;
				}

				return obj;
			})
			.catch((error) => {
				spinalLog.error(`[_getVariablesValues] - Failed to read node values from ${url} due to:`, error);
				return {};
			});
	}

	private delay(ms: number) {
		return new Promise((resolve, reject) => {
			setTimeout(() => {
				resolve(true);
			}, ms);
		});
	}
}

export const discover = new SpinalDiscover();
