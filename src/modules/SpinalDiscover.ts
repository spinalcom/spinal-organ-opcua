import { EventEmitter } from "events";
import { coerceNodeId, NodeClass, UserIdentityInfo, UserTokenType } from "node-opcua";
import { SpinalOPCUADiscoverModel, OPCUA_ORGAN_STATES, OPCUA_ORGAN_USER_CHOICE, IServer } from "spinal-model-opcua";

import { IDiscoverGateway } from "../interfaces/IDiscoverGateway";
import { IOPCNode } from "../interfaces/OPCNode";
import { ITreeOption } from "../interfaces/ITreeOption";

import { _transformTreeToGraphRecursively, createExistingDeviceIndex, getNodeAlreadyCreated } from "../utils/transformTreeToGraph";
import { getServerUrl, getVariablesList } from "../utils/Functions";
import { getOrGenNetworkNode } from "../utils/addNetworkToGraph";
import OPCUAService, { OPCUAConnectionError } from "../utils/OPCUAService";
import discoveringStore from "../utils/discoveringProcessStore";
import { coerceBoolean, discoverIsCancelled, executeConcurrently, getConfig, getDeepestCommonPath, getDiscoveryCacheKey, getNodeKey, normalizePath } from "../utils/utils";
import { SpinalQueuing } from "../utils/SpinalQueuing";
import { SpinalContext, SpinalNode } from "spinal-env-viewer-graph-service";
import OPCUAFactory from "../utils/OPCUAFactory";
import spinalLog from "../utils/displayLog";

// import * as testJSON from "./test.json";

const userIdentity: UserIdentityInfo = { type: UserTokenType.Anonymous };

interface IDiscoveryPlan {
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
			const trees = this._buildTreesByGatewayPaths(discovered);

			await model.setTreeDiscovered({ nodeId: "root", displayName: "Root", children: trees });
			spinalLog.log(`${model.network?.name?.get()} discovered !!`);
			model.changeState(OPCUA_ORGAN_STATES.discovered);
			return trees;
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
				const tree = await this._discoverDevice(plan.server, model, plan.rootPath);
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
			const tree = await this._discoverDevice(plan.server, model, plan.rootPath);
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

	private async _discoverDevice(server: IDiscoverGateway, model: SpinalOPCUADiscoverModel, rootPath?: string) {
		const discoverResult = await this._getOPCUATree(server, model, rootPath);
		if (!discoverResult) return;

		return discoverResult.tree;
	}

	private _buildDiscoveryPlans(gateways: spinal.Model[]): IDiscoveryPlan[] {
		const testMode = this._isTestMode();
		const requests = gateways.map((gateway) => {
			const server = gateway.get() as IDiscoverGateway;
			return {
				gateway,
				server,
				url: getServerUrl(server),
				gatewayKey: this._getGatewayKey(server),
				rootPath: this._getRootPath(server),
			};
		});

		const cachedPlansByKey = new Map<string, IDiscoveryPlan>();
		const requestsByGateway = new Map<string, typeof requests>();
		for (const request of requests) {
			const discoveryCacheKey = getDiscoveryCacheKey(request.url, request.rootPath);

			if (testMode) {
				const existingPlan = cachedPlansByKey.get(discoveryCacheKey);
				if (existingPlan) {
					existingPlan.coveredGateways.push(request.gateway);
				} else {
					cachedPlansByKey.set(discoveryCacheKey, {
						server: {
							...request.server,
							entryPoint: request.rootPath,
							useLastResult: true,
						},
						url: request.url,
						rootPath: request.rootPath,
						coveredGateways: [request.gateway],
					});
				}

				const cacheStatus = discoveringStore.fileExist(discoveryCacheKey) ? "found" : "missing";
				spinalLog.log(`[TEST MODE] [${request.url}] cache ${cacheStatus} for ${request.rootPath}`);
				continue;
			}

			const canUseLastResult = request.server.useLastResult === true
				&& discoveringStore.fileExist(discoveryCacheKey);

			if (canUseLastResult) {
				const existingPlan = cachedPlansByKey.get(discoveryCacheKey);
				if (existingPlan) {
					existingPlan.coveredGateways.push(request.gateway);
				} else {
					cachedPlansByKey.set(discoveryCacheKey, {
						server: {
							...request.server,
							entryPoint: request.rootPath,
							useLastResult: true,
						},
						url: request.url,
						rootPath: request.rootPath,
						coveredGateways: [request.gateway],
					});
				}

				spinalLog.log(`[${request.url}] cached result found for ${request.rootPath}; path kept outside grouping`);
				continue;
			}

			if (request.server.useLastResult === true) {
				spinalLog.log(`[${request.url}] no cached result for ${request.rootPath}; path will be grouped and rediscovered`);
			}

			const groupedRequests = requestsByGateway.get(request.gatewayKey) || [];
			groupedRequests.push(request);
			requestsByGateway.set(request.gatewayKey, groupedRequests);
		}

		const groupedPlans = Array.from(requestsByGateway.values()).map((groupedRequests) => {
			const rootPath = getDeepestCommonPath(groupedRequests.map((request) => request.rootPath));
			const firstRequest = groupedRequests[0];
			const url = firstRequest.url;
			const server: IDiscoverGateway = {
				...firstRequest.server,
				entryPoint: rootPath,
				useLastResult: false,
			};

			spinalLog.log(`[${url}] ${groupedRequests.length} path(s) grouped; discovery root: ${rootPath}`);

			return {
				server,
				url,
				rootPath,
				coveredGateways: groupedRequests.map((request) => request.gateway),
			};
		});

		return [...cachedPlansByKey.values(), ...groupedPlans];
	}

	private _getGatewayKey(server: IDiscoverGateway): string {
		const address = String(server.address || "").trim().toLowerCase();
		const port = String(server.port || "").trim();
		const endpoint = normalizePath(`/${server.endpoint || ""}`).replace(/^\/|\/$/g, "");
		return JSON.stringify([address, port, endpoint]);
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

	private async _getOPCUATree(server: IDiscoverGateway, model: SpinalOPCUADiscoverModel, rootPath?: string) {
		const _url = getServerUrl(server);
		const entryPointPath = rootPath || this._getRootPath(server);
		const discoveryCacheKey = getDiscoveryCacheKey(_url, entryPointPath);

		if (this._isTestMode()) {
			spinalLog.log(`[TEST MODE] [${server.address}] loading ${entryPointPath} from discover.db without OPC UA connection`);
			return this._getCachedDiscovery(discoveryCacheKey, server, entryPointPath);
		}

		let useLastResult = server?.useLastResult || false;
		if (useLastResult && !discoveringStore.fileExist(discoveryCacheKey)) useLastResult = false;

		spinalLog.log("discovering", server.address, useLastResult ? "using last result" : "starting from scratch");

		const opcuaService: OPCUAService = OPCUAFactory.getOPCUAInstance(_url, model);
		const discoverTree = async (reuseLastResult: boolean) => {
			const options: ITreeOption = {
				useLastResult: reuseLastResult,
				useBroadCast: true,
				entryPointPath,
				connectionTimeoutMs: this._getDiscoveryConnectionTimeout(),
			};
			const result = await opcuaService.getTree(options);
			if (!result || !result.tree || !result.tree.children) throw new Error("No tree discovered");

			result.tree.server = server;
			return result;
		};

		try {
			return await discoverTree(useLastResult);
		} catch (error) {
			if (useLastResult && !(error instanceof OPCUAConnectionError)) {
				spinalLog.warn(
					`[${server.address}] saved discovery is unusable for ${entryPointPath}; restarting from scratch: `
					+ `"${error instanceof Error ? error.message : String(error)}"`
				);

				try {
					return await discoverTree(false);
				} catch (freshDiscoveryError) {
					spinalLog.warn(
						`[${server.address}] fresh discovery failed for ${entryPointPath}: `
						+ `"${freshDiscoveryError instanceof Error ? freshDiscoveryError.message : String(freshDiscoveryError)}"`
					);
					throw freshDiscoveryError;
				}
			}

			spinalLog.warn(
				`[${server.address}] discovery failed for ${entryPointPath}: `
				+ `"${error instanceof Error ? error.message : String(error)}"`
			);
			throw error;
		} finally {
			// Disable disconnect to keep the connection alive for future operations
			// await opcuaService.disconnect();
		}
	}

	private _getCachedDiscovery(discoveryCacheKey: string, server: IDiscoverGateway, entryPointPath: string) {
		const progress = discoveringStore.getProgress(discoveryCacheKey);
		if (!progress || !progress.nodesObj || typeof progress.nodesObj !== "object") {
			throw new Error(`[TEST MODE] no saved discovery found for ${entryPointPath}`);
		}

		const nodesObj: { [key: string]: IOPCNode } = progress.nodesObj;
		const variables: string[] = [];
		const roots: IOPCNode[] = [];

		for (const key of Object.keys(nodesObj)) {
			const node = nodesObj[key];
			if (!node || typeof node !== "object") continue;
			node.children = [];
			if (node.nodeClass === 2 && node.nodeId != null) variables.push(node.nodeId.toString());
		}

		for (const key of Object.keys(nodesObj)) {
			const node = nodesObj[key];
			if (!node || typeof node !== "object") continue;

			const parent = node.parentId != null ? nodesObj[node.parentId.toString()] : undefined;
			if (parent) parent.children.push(node);
			else roots.push(node);
		}

		const normalizedEntryPoint = normalizePath(`/${entryPointPath}`);
		const tree = roots.find((node) => normalizePath(node.path || "") === normalizedEntryPoint) || roots[0];
		if (!tree) throw new Error(`[TEST MODE] saved discovery is empty for ${entryPointPath}`);

		tree.server = server;
		return { tree, variables };
	}

	private _buildTreesByGatewayPaths(discovered: IOPCNode[]): IOPCNode[] {
		type PathTreeNode = {
			path: string;
			segment: string;
			cachedTree?: IOPCNode;
			children: Map<string, PathTreeNode>;
		};

		const treesByGateway = new Map<string, IOPCNode[]>();
		for (const tree of discovered) {
			if (!tree.server || !tree.path) continue;
			const gatewayKey = this._getGatewayKey(tree.server as IDiscoverGateway);
			const gatewayTrees = treesByGateway.get(gatewayKey) || [];
			gatewayTrees.push(tree);
			treesByGateway.set(gatewayKey, gatewayTrees);
		}

		return Array.from(treesByGateway.values()).map((gatewayTrees) => {
			const commonPath = getDeepestCommonPath(gatewayTrees.map((tree) => tree.path));
			const commonParts = this._getPathParts(commonPath);
			const server = gatewayTrees[0].server;
			const root: PathTreeNode = {
				path: commonPath,
				segment: commonParts[commonParts.length - 1] || "Objects",
				children: new Map(),
			};

			for (const cachedTree of gatewayTrees) {
				const pathParts = this._getPathParts(cachedTree.path);
				let current = root;

				if (pathParts.length === commonParts.length) current.cachedTree = cachedTree;
				for (let index = commonParts.length; index < pathParts.length; index++) {
					const segment = pathParts[index];
					const nodePath = `/${pathParts.slice(0, index + 1).join("/")}`;
					let child = current.children.get(segment);
					if (!child) {
						child = { path: nodePath, segment, children: new Map() };
						current.children.set(segment, child);
					}

					current = child;
					if (index === pathParts.length - 1) current.cachedTree = cachedTree;
				}
			}

			const renderNode = (pathNode: PathTreeNode): IOPCNode => {
				const node = pathNode.cachedTree || {
					displayName: pathNode.segment.replace(/^\d+:/, ""),
					browseName: pathNode.segment,
					nodeId: coerceNodeId(`ns=0;s=OPCUA_TREE:${pathNode.path}`),
					nodeClass: NodeClass.Object,
					path: pathNode.path,
					children: [],
				};
				const children = node.children || [];

				for (const childPathNode of pathNode.children.values()) {
					const child = renderNode(childPathNode);
					const existingIndex = children.findIndex((existingChild) => normalizePath(existingChild.path || "") === childPathNode.path);
					if (existingIndex === -1) children.push(child);
					else children[existingIndex] = child;
				}

				node.children = children;
				return node;
			};

			const tree = renderNode(root);
			tree.server = server;
			spinalLog.log(`[${getServerUrl(server)}] tree root: ${tree.displayName}; ${gatewayTrees.length} discovered path(s) merged`);
			return tree;
		});
	}

	private _isTestMode(): boolean {
		return coerceBoolean(process.env.OPCUA_TEST_MODE);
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
		if (this._isTestMode()) {
			const cachedValues: { [key: string]: { dataType: string; value: any } } = {};
			for (const variable of variables) {
				if (variable.value == null) continue;
				cachedValues[getNodeKey(variable)] = variable.value;
			}
			return cachedValues;
		}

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
