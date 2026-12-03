import { SpinalOPCUAListener } from "spinal-model-opcua";
import { MinPriorityQueue } from "@datastructures-js/priority-queue";

import { SpinalQueuing } from "../utils/SpinalQueuing";
import { SpinalDevice } from "./SpinalDevice";
import * as lodash from "lodash";
import { SpinalNetworkUtils } from "../utils/SpinalNetworkUtils";
import { ClientMonitoredItemBase, coerceNodeId } from "node-opcua";
import OPCUAService from "../utils/OPCUAService";
import { IOPCNode } from "../interfaces/OPCNode";
import { getServerUrl } from "../utils/Functions";
import { ISpinalInterval } from "../interfaces/IntervalTypes";
import { executeConcurrently, getNodeKey, normalizePath } from "../utils/utils";
import OPCUAFactory from "../utils/OPCUAFactory";
import { IProfile } from "../interfaces/IProfile";
import { OPCUAProfileService } from "../utils/profile_service";
import spinalLog from "../utils/displayLog";

class SpinalMonitoring {
	private devicesToMonitorQueue: SpinalQueuing = new SpinalQueuing();
	private priorityQueue: MinPriorityQueue<{ interval: number }> = new MinPriorityQueue();
	private isProcessing: boolean = false;
	private intervalTimesMap: Map<number, { [key: string]: ISpinalInterval[] }> = new Map();
	private spinalDevicesStore: Map<string, SpinalDevice> = new Map();
	private idNetworkToSpinalDevice: Map<string, SpinalDevice> = new Map();
	private spinalNetworkUtils: SpinalNetworkUtils = SpinalNetworkUtils.getInstance();
	private covItemToMonitoring: Map<string, Map<string, ClientMonitoredItemBase>> = new Map();
	private monitoringMapQueue: SpinalQueuing = new SpinalQueuing();
	private initializationPromise?: Promise<void>;
	private scheduledIntervals: Set<number> = new Set();

	constructor() {}

	public async addToDeviceToMonitorQueue(spinalListenerModel: SpinalOPCUAListener): Promise<void> {
		this.devicesToMonitorQueue.addToQueue(spinalListenerModel);
	}

	init() {
		this.devicesToMonitorQueue.on("start", () => this.startDeviceInitialisation());

		this.monitoringMapQueue.on("start", async () => this._addAllDeviceDataToMaps());
	}

	public async startDeviceInitialisation() {
		if (this.initializationPromise) return this.initializationPromise;

		this.initializationPromise = this._drainDeviceInitialisation().finally(() => {
			this.initializationPromise = undefined;
		});
		return this.initializationPromise;
	}

	private async _drainDeviceInitialisation(): Promise<void> {
		while (!this.devicesToMonitorQueue.isEmpty()) {
			const modelInQueue = this.devicesToMonitorQueue.getQueue(); // get all models as array
			this.devicesToMonitorQueue.refresh(); // clear the queue

			spinalLog.log(`${modelInQueue.length} devices found, start formatting and binding`);

			const devices = await this.initAllListenersModels(modelInQueue);

			await this._bindDevices(devices);
		}

		if (!this.isProcessing) {
			this.isProcessing = true;
			void this.startMonitoring();
		}
	}

	public async initAllListenersModels(spinalListenerModels: SpinalOPCUAListener[]): Promise<SpinalDevice[]> {
		return this.spinalNetworkUtils.initAllListenersModels(spinalListenerModels);
	}

	public async startMonitoring() {
		let p = true;
		while (p) {
			if (this.priorityQueue.isEmpty()) {
				await this.waitFct(100);
				continue;
			}

			//@ts-ignore
			const { priority, element: intervalData } = this.priorityQueue.dequeue();
			const data = this.intervalTimesMap.get(intervalData.interval);

			if (!data) continue; // if no data for this interval, continue to next iteration and not add to the queue

			// if the priority is greater than the current time, we need to wait for the next iteration
			if (priority > Date.now()) {
				this.priorityQueue.enqueue({ interval: intervalData.interval }, priority);
				await this.waitFct(Math.min(priority - Date.now(), 250));
				continue;
			}

			await this.updateData(data, intervalData.interval, priority);
		}
	}

	public async updateData(data: { [key: string]: ISpinalInterval[] }, interval: number, date?: number) {
		try {
			// if a date is provided, we wait for the next update
			if (date && Date.now() < date) {
				spinalLog.log(`waiting ${(date - Date.now()) / 1000}s, for the next update`);
				await this.waitFct(date - Date.now());
			}

			const valuesObj = await this._getOPCValues(data);
			const deviceIds = Object.keys(valuesObj);

			await executeConcurrently(
				deviceIds,
				async (deviceId) => {
					await this.spinalDevicesStore.get(deviceId)?.updateEndpoints(valuesObj[deviceId]);
				},
				8,
			);

			// this.priorityQueue.enqueue({ interval }, Date.now() + interval);
		} catch (error) {
			spinalLog.error(error);
		} finally {
			this.priorityQueue.enqueue({ interval }, Number(interval) + Date.now());
		}
	}

	private _bindDevices(devices: SpinalDevice[]) {
		spinalLog.log(`Binding devices to their respective models and profiles...`);

		for (const spinalDevice of devices) {
			this.spinalDevicesStore.set(spinalDevice.deviceInfo.id, spinalDevice); // save the device in the map to be able to retrieve it later

			const spinalModel = spinalDevice.spinalListenerModel;
			const profile = spinalDevice.profileId;

			spinalModel.monitored.bind(async () => {
				const deviceIsMonitored = spinalModel.monitored.get();
				const deviceInfo = spinalDevice.deviceInfo;

				// const serverInfo = network.info.serverInfo.get()
				const url = getServerUrl(spinalDevice.server);

				if (!deviceIsMonitored) {
					spinalLog.log(deviceInfo.name, "is stopped");
					this._removeFromMaps(deviceInfo.id, url);
					this._stopCovItems(deviceInfo.id);
					return;
				}

				spinalLog.log(deviceInfo.name, "is monitored");
				await spinalDevice.init();
				this.monitoringMapQueue.addToQueue({ url, spinalDevice, profile });
				// await this._addDeviceDataToMaps(url, spinalDevice, profile);
			});
		}
	}

	private async _addAllDeviceDataToMaps() {
		const queueData = this.monitoringMapQueue.getQueue(); // get all models as array
		this.monitoringMapQueue.refresh(); // clear the queue

		await executeConcurrently(queueData, async ({ url, spinalDevice }) => {
			const profileData = OPCUAProfileService.getInstance().getProfile(spinalDevice.profileId || "");

			if (!profileData) {
				spinalLog.warn(`Profile data not found for device ${spinalDevice.deviceInfo.name} with profileId ${spinalDevice.profileId}`);
				return;
			}

			await this._addDeviceDataToMaps(url, spinalDevice, profileData);
		}, 5);
	}

	private async _addDeviceDataToMaps(url: string, spinalDevice: SpinalDevice, profile: IProfile) {
		const covGroups: IOPCNode[][] = [];

		for (const intervalData of profile.intervals) {
			if (isNaN(intervalData.value) || !intervalData.children?.length) continue;

			const interval = Number(intervalData.value);

			// if interval is 0, we need to monitor the items with COV (Change of Value) instead of adding them to the interval map
			if (interval == 0) {
				covGroups.push(intervalData.children as IOPCNode[]);
				continue; // go to next interval
			}

			// add to interval map
			this._addItemTointervalMap(url, spinalDevice, intervalData);
			this._addItemToPriorityQueue(interval);
		}

		await executeConcurrently(covGroups, (nodes) => this.monitorWithCov(url, spinalDevice, nodes), 2);
	}

	private _addItemTointervalMap(url: string, spinalDevice: SpinalDevice, intervalData: IProfile["intervals"][0]) {
		const interval = Number(intervalData.value);
		if (isNaN(interval) || !intervalData.children?.length) return;

		let intervalObj = this.intervalTimesMap.get(interval) || {};
		let intervalList = intervalObj[url] || [];

		const nodeToUpdate = intervalData.children.map((child: any) => {
			const key = getNodeKey(child);
			this.idNetworkToSpinalDevice.set(this._getServerNodeKey(url, key), spinalDevice);
			return { path: normalizePath(child.path), nodeId: child.nodeId || child.idNetwork };
		});

		const existingIndex = intervalList.findIndex((entry) => entry.id === spinalDevice.deviceInfo.id);
		if (existingIndex >= 0) {
			const existingNodes = intervalList[existingIndex].nodeToUpdate;
			const uniqueNodes = new Map(existingNodes.map((node) => [getNodeKey(node), node]));
			for (const node of nodeToUpdate) uniqueNodes.set(getNodeKey(node), node);
			intervalList[existingIndex] = { id: spinalDevice.deviceInfo.id, nodeToUpdate: Array.from(uniqueNodes.values()) };
		} else {
			intervalList.push({ id: spinalDevice.deviceInfo.id, nodeToUpdate });
		}

		intervalObj[url] = intervalList;

		this.intervalTimesMap.set(interval, intervalObj);
		return { interval, intervalObj };
	}

	private _addItemToPriorityQueue(interval: number) {
		if (this.scheduledIntervals.has(interval)) return true;

		this.scheduledIntervals.add(interval);
		this.priorityQueue.enqueue({ interval }, interval + Date.now());
		return false;
	}

	private _getServerNodeKey(url: string, nodeKey: string): string {
		return JSON.stringify([url, nodeKey]);
	}

	private _removeFromMaps(deviceId: string, url: string) {
		this.intervalTimesMap.forEach((valueObj, key) => {
			if (valueObj[url]) {
				valueObj[url] = valueObj[url].filter((entry) => {
					if (entry.id !== deviceId) return true;

					for (const node of entry.nodeToUpdate) {
						const nodeKey = this._getServerNodeKey(url, getNodeKey(node));
						if (this.idNetworkToSpinalDevice.get(nodeKey)?.deviceInfo.id === deviceId) this.idNetworkToSpinalDevice.delete(nodeKey);
					}

					return false;
				});
				this.intervalTimesMap.set(key, valueObj);
			}
			//    this.intervalTimesMap.set(key, value.filter(el => el.id !== deviceId));
		});
	}

	private async _stopCovItems(deviceId: string) {
		const monitoredItems = this.covItemToMonitoring.get(deviceId);
		if (!monitoredItems) return;

		const promises = Array.from(monitoredItems.entries()).map(async ([nodeId, item]) => {
			try {
				await item.terminate();
				monitoredItems.delete(nodeId);
			} catch (error) {}
		});

		await Promise.all(promises);
		if (monitoredItems.size === 0) this.covItemToMonitoring.delete(deviceId);
	}

	private waitFct(nb: number): Promise<void> {
		return new Promise((resolve) => {
			setTimeout(
				() => {
					resolve();
				},
				nb >= 0 ? nb : 0,
			);
		});
	}

	private _getOPCValues(obj: { [key: string]: ISpinalInterval[] }): Promise<{ [key: string]: IOPCNode[] }> {
		const urls = Object.keys(obj);
		const promises = [];
		if (!urls.length) return Promise.resolve({});

		for (const url of urls) {
			const uniqueNodes = new Map<string, IOPCNode>();
			for (const intervalData of obj[url]) {
				for (const node of intervalData.nodeToUpdate) uniqueNodes.set(getNodeKey(node), node);
			}
			const nodesToUpdate = Array.from(uniqueNodes.values());
			promises.push(this._getVariablesValues(url, nodesToUpdate));
		}

		return Promise.all(promises).then((result) => {
			const opcNodeObj: { [key: string]: IOPCNode[] } = {};

			// result is an array of arrays, we need to flatten it and classify by device id
			for (let index = 0; index < result.length; index++) {
				for (const opcNode of result[index]) {
					if (!opcNode || !opcNode.nodeId) continue; // skip if no nodeId

					const key = this._getServerNodeKey(urls[index], getNodeKey(opcNode));
					const device = this.idNetworkToSpinalDevice.get(key);

					if (!device) continue;

					const deviceId = device.deviceInfo.id;
					if (!opcNodeObj[deviceId]) opcNodeObj[deviceId] = [];

					opcNodeObj[deviceId].push(opcNode);
				}
			}

			return opcNodeObj;
		});
	}

	private async _getVariablesValues(endpointUrl: string, variableNodes: IOPCNode[]): Promise<IOPCNode[]> {
		try {
			if (!Array.isArray(variableNodes)) variableNodes = [variableNodes];

			const opcuaService: OPCUAService = OPCUAFactory.getOPCUAInstance(endpointUrl);
			await opcuaService.checkAndReestablishConnection();

			const { values, invalidNodeIds } = await opcuaService.readNodeValueWithInvalidNodeIds(variableNodes);
			const staleNodes = variableNodes.filter((node) => invalidNodeIds.has(node?.nodeId?.toString()));
			const refreshedNodes = staleNodes.length ? await opcuaService.getNodesNewInfoByPath(staleNodes) : [];
			const refreshedByKey = new Map(refreshedNodes.map((node) => [getNodeKey(node), node]));

			const result: IOPCNode[] = [];
			for (let index = 0; index < variableNodes.length; index++) {
				const node = variableNodes[index];
				if (invalidNodeIds.has(node?.nodeId?.toString())) {
					const refreshedNode = refreshedByKey.get(getNodeKey(node));
					if (refreshedNode) result.push(refreshedNode);
				} else {
					result.push({ ...node, value: values[index] });
				}
			}

			return result;
		} catch (error) {
			spinalLog.error(`[_getVariablesValues] - Failed to read node values from ${endpointUrl}:`, error);
			return [];
		}
	}

	// private _updateProfile(profileId: string, devicesIds: string[]) {
	// 	return devicesIds.map((deviceId) => {
	// 		const device = this.spinalDevicesStore.get(deviceId);
	// 		if (!device) return;

	// 		device.restartMonitoring();
	// 	});
	// }

	private async monitorWithCov(url: string, spinalDevice: SpinalDevice, nodes: IOPCNode[]) {
		try {
			// spinalLog.log(`Monitoring ${nodes.length} nodes with COV for device ${spinalDevice.deviceInfo.name} at ${url}`);
			const isCov = true;
			// const idsToPaths: { [key: string]: string } = {};

			const opcNodes = await this._getVariablesValues(url, nodes);
			await spinalDevice.updateEndpoints(opcNodes, isCov); // update the endpoints node with the new values (name, path, value)

			// // get new ids from opcNodes and save the path to be able to retrieve it later
			// const ids = opcNodes.map((el) => {
			//     const nodeId = el?.nodeId?.toString();
			//     idsToPaths[nodeId] = normalizePath(el.path || "") || nodeId; // save the path to be able to retrieve it later
			//     return nodeId;
			// });

			// connect to the OPCUA server and monitor the items
			const opcuaService: OPCUAService = OPCUAFactory.getOPCUAInstance(url);
			await opcuaService.checkAndReestablishConnection();

			const chunked = lodash.chunk(opcNodes, 100);

			await executeConcurrently(chunked, async (itemsChunked) => {
				await opcuaService.monitorItem(
					itemsChunked,
					(node, dataValue) => this._monitorCallback(node, dataValue, spinalDevice, isCov),
					false,
					(monitorItem) => {
						const nodeId = monitorItem?.itemToMonitor?.nodeId?.toString();
						const monitoredItems = this.covItemToMonitoring.get(spinalDevice.deviceInfo.id) || new Map();
						monitoredItems.set(nodeId, monitorItem);
						this.covItemToMonitoring.set(spinalDevice.deviceInfo.id, monitoredItems);
					},
				);
			}, 2);
		} catch (error) {
			spinalLog.log(`Failed to monitor nodes with COV for device ${spinalDevice.deviceInfo.name} at ${url} due to:`, error);
		}
	}

	private _monitorCallback(node: IOPCNode, dataValue: any, spinalDevice: SpinalDevice, isCov: boolean) {
		if (!dataValue || typeof dataValue?.value == "undefined") return;
		// const value = ["string", "number", "boolean"].includes(typeof dataValue?.value) ? dataValue?.value : null;
		const value = dataValue?.value ?? null;
		const nodePath = getNodeKey(node);
		const nodeId = node?.nodeId?.toString();

		spinalLog.log(`[COV] - receive COV notif from OPCUA server: ${nodePath} change event ${value}`);

		void Promise.resolve(spinalDevice.updateEndpoints([{ path: nodePath, nodeId: coerceNodeId(nodeId), value: { value: value, dataType: typeof value } }], isCov)).catch((error) => {
			spinalLog.error(`[COV] - failed to update ${nodePath}:`, error);
		});
	}
}

const spinalMonitoring = new SpinalMonitoring();
spinalMonitoring.init();

export default spinalMonitoring;
export { spinalMonitoring };
