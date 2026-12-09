"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.spinalMonitoring = void 0;
const priority_queue_1 = require("@datastructures-js/priority-queue");
const SpinalQueuing_1 = require("../utils/SpinalQueuing");
const lodash = __importStar(require("lodash"));
const SpinalNetworkUtils_1 = require("../utils/SpinalNetworkUtils");
const node_opcua_1 = require("node-opcua");
const Functions_1 = require("../utils/Functions");
const utils_1 = require("../utils/utils");
const OPCUAFactory_1 = __importDefault(require("../utils/OPCUAFactory"));
const profile_service_1 = require("../utils/profile_service");
const displayLog_1 = __importDefault(require("../utils/displayLog"));
class SpinalMonitoring {
    constructor() {
        this.devicesToMonitorQueue = new SpinalQueuing_1.SpinalQueuing();
        this.priorityQueue = new priority_queue_1.MinPriorityQueue();
        this.isProcessing = false;
        this.intervalTimesMap = new Map();
        this.spinalDevicesStore = new Map();
        this.idNetworkToSpinalDevice = new Map();
        this.spinalNetworkUtils = SpinalNetworkUtils_1.SpinalNetworkUtils.getInstance();
        this.covItemToMonitoring = new Map();
        this.monitoringMapQueue = new SpinalQueuing_1.SpinalQueuing();
        this.scheduledIntervals = new Set();
    }
    async addToDeviceToMonitorQueue(spinalListenerModel) {
        this.devicesToMonitorQueue.addToQueue(spinalListenerModel);
    }
    init() {
        this.devicesToMonitorQueue.on("start", () => this.startDeviceInitialisation());
        this.monitoringMapQueue.on("start", async () => this._addAllDeviceDataToMaps());
    }
    async startDeviceInitialisation() {
        if (this.initializationPromise)
            return this.initializationPromise;
        this.initializationPromise = this._drainDeviceInitialisation().finally(() => {
            this.initializationPromise = undefined;
        });
        return this.initializationPromise;
    }
    async _drainDeviceInitialisation() {
        while (!this.devicesToMonitorQueue.isEmpty()) {
            const modelInQueue = this.devicesToMonitorQueue.getQueue(); // get all models as array
            this.devicesToMonitorQueue.refresh(); // clear the queue
            displayLog_1.default.log(`${modelInQueue.length} devices found, start formatting and binding`);
            const devices = await this.initAllListenersModels(modelInQueue);
            await this._bindDevices(devices);
        }
        if (!this.isProcessing) {
            this.isProcessing = true;
            void this.startMonitoring();
        }
    }
    async initAllListenersModels(spinalListenerModels) {
        return this.spinalNetworkUtils.initAllListenersModels(spinalListenerModels);
    }
    async startMonitoring() {
        let p = true;
        while (p) {
            if (this.priorityQueue.isEmpty()) {
                await this.waitFct(100);
                continue;
            }
            //@ts-ignore
            const { priority, element: intervalData } = this.priorityQueue.dequeue();
            const data = this.intervalTimesMap.get(intervalData.interval);
            if (!data)
                continue; // if no data for this interval, continue to next iteration and not add to the queue
            // if the priority is greater than the current time, we need to wait for the next iteration
            if (priority > Date.now()) {
                this.priorityQueue.enqueue({ interval: intervalData.interval }, priority);
                await this.waitFct(Math.min(priority - Date.now(), 250));
                continue;
            }
            await this.updateData(data, intervalData.interval, priority);
        }
    }
    async updateData(data, interval, date) {
        try {
            // if a date is provided, we wait for the next update
            if (date && Date.now() < date) {
                displayLog_1.default.log(`waiting ${(date - Date.now()) / 1000}s, for the next update`);
                await this.waitFct(date - Date.now());
            }
            const valuesObj = await this._getOPCValues(data);
            const deviceIds = Object.keys(valuesObj);
            await (0, utils_1.executeConcurrently)(deviceIds, async (deviceId) => {
                await this.spinalDevicesStore.get(deviceId)?.updateEndpoints(valuesObj[deviceId]);
            }, 8);
            // this.priorityQueue.enqueue({ interval }, Date.now() + interval);
        }
        catch (error) {
            displayLog_1.default.error(error);
        }
        finally {
            this.priorityQueue.enqueue({ interval }, Number(interval) + Date.now());
        }
    }
    _bindDevices(devices) {
        displayLog_1.default.log(`Binding devices to their respective models and profiles...`);
        for (const spinalDevice of devices) {
            this.spinalDevicesStore.set(spinalDevice.deviceInfo.id, spinalDevice); // save the device in the map to be able to retrieve it later
            const spinalModel = spinalDevice.spinalListenerModel;
            const profile = spinalDevice.profileId;
            spinalModel.monitored.bind(async () => {
                const deviceIsMonitored = spinalModel.monitored.get();
                const deviceInfo = spinalDevice.deviceInfo;
                // const serverInfo = network.info.serverInfo.get()
                const url = (0, Functions_1.getServerUrl)(spinalDevice.server);
                if (!deviceIsMonitored) {
                    displayLog_1.default.log(deviceInfo.name, "is stopped");
                    this._removeFromMaps(deviceInfo.id, url);
                    this._stopCovItems(deviceInfo.id);
                    return;
                }
                displayLog_1.default.log(deviceInfo.name, "is monitored");
                await spinalDevice.init();
                this.monitoringMapQueue.addToQueue({ url, spinalDevice, profile });
                // await this._addDeviceDataToMaps(url, spinalDevice, profile);
            });
        }
    }
    async _addAllDeviceDataToMaps() {
        const queueData = this.monitoringMapQueue.getQueue(); // get all models as array
        this.monitoringMapQueue.refresh(); // clear the queue
        await (0, utils_1.executeConcurrently)(queueData, async ({ url, spinalDevice }) => {
            const profileData = profile_service_1.OPCUAProfileService.getInstance().getProfile(spinalDevice.profileId || "");
            if (!profileData) {
                displayLog_1.default.warn(`Profile data not found for device ${spinalDevice.deviceInfo.name} with profileId ${spinalDevice.profileId}`);
                return;
            }
            await this._addDeviceDataToMaps(url, spinalDevice, profileData);
        }, 5);
    }
    async _addDeviceDataToMaps(url, spinalDevice, profile) {
        const covGroups = [];
        for (const intervalData of profile.intervals) {
            if (isNaN(intervalData.value) || !intervalData.children?.length)
                continue;
            const interval = Number(intervalData.value);
            // if interval is 0, we need to monitor the items with COV (Change of Value) instead of adding them to the interval map
            if (interval == 0) {
                covGroups.push(intervalData.children);
                continue; // go to next interval
            }
            // add to interval map
            this._addItemTointervalMap(url, spinalDevice, intervalData);
            this._addItemToPriorityQueue(interval);
        }
        await (0, utils_1.executeConcurrently)(covGroups, (nodes) => this.monitorWithCov(url, spinalDevice, nodes), 2);
    }
    _addItemTointervalMap(url, spinalDevice, intervalData) {
        const interval = Number(intervalData.value);
        if (isNaN(interval) || !intervalData.children?.length)
            return;
        let intervalObj = this.intervalTimesMap.get(interval) || {};
        let intervalList = intervalObj[url] || [];
        const nodeToUpdate = intervalData.children.map((child) => {
            const key = (0, utils_1.getNodeKey)(child);
            this.idNetworkToSpinalDevice.set(this._getServerNodeKey(url, key), spinalDevice);
            return { path: (0, utils_1.normalizePath)(child.path), nodeId: child.nodeId || child.idNetwork };
        });
        const existingIndex = intervalList.findIndex((entry) => entry.id === spinalDevice.deviceInfo.id);
        if (existingIndex >= 0) {
            const existingNodes = intervalList[existingIndex].nodeToUpdate;
            const uniqueNodes = new Map(existingNodes.map((node) => [(0, utils_1.getNodeKey)(node), node]));
            for (const node of nodeToUpdate)
                uniqueNodes.set((0, utils_1.getNodeKey)(node), node);
            intervalList[existingIndex] = { id: spinalDevice.deviceInfo.id, nodeToUpdate: Array.from(uniqueNodes.values()) };
        }
        else {
            intervalList.push({ id: spinalDevice.deviceInfo.id, nodeToUpdate });
        }
        intervalObj[url] = intervalList;
        this.intervalTimesMap.set(interval, intervalObj);
        return { interval, intervalObj };
    }
    _addItemToPriorityQueue(interval) {
        if (this.scheduledIntervals.has(interval))
            return true;
        this.scheduledIntervals.add(interval);
        this.priorityQueue.enqueue({ interval }, interval + Date.now());
        return false;
    }
    _getServerNodeKey(url, nodeKey) {
        return JSON.stringify([url, nodeKey]);
    }
    _removeFromMaps(deviceId, url) {
        this.intervalTimesMap.forEach((valueObj, key) => {
            if (valueObj[url]) {
                valueObj[url] = valueObj[url].filter((entry) => {
                    if (entry.id !== deviceId)
                        return true;
                    for (const node of entry.nodeToUpdate) {
                        const nodeKey = this._getServerNodeKey(url, (0, utils_1.getNodeKey)(node));
                        if (this.idNetworkToSpinalDevice.get(nodeKey)?.deviceInfo.id === deviceId)
                            this.idNetworkToSpinalDevice.delete(nodeKey);
                    }
                    return false;
                });
                this.intervalTimesMap.set(key, valueObj);
            }
            //    this.intervalTimesMap.set(key, value.filter(el => el.id !== deviceId));
        });
    }
    async _stopCovItems(deviceId) {
        const monitoredItems = this.covItemToMonitoring.get(deviceId);
        if (!monitoredItems)
            return;
        const promises = Array.from(monitoredItems.entries()).map(async ([nodeId, item]) => {
            try {
                await item.terminate();
                monitoredItems.delete(nodeId);
            }
            catch (error) { }
        });
        await Promise.all(promises);
        if (monitoredItems.size === 0)
            this.covItemToMonitoring.delete(deviceId);
    }
    waitFct(nb) {
        return new Promise((resolve) => {
            setTimeout(() => {
                resolve();
            }, nb >= 0 ? nb : 0);
        });
    }
    _getOPCValues(obj) {
        const urls = Object.keys(obj);
        const promises = [];
        if (!urls.length)
            return Promise.resolve({});
        for (const url of urls) {
            const uniqueNodes = new Map();
            for (const intervalData of obj[url]) {
                for (const node of intervalData.nodeToUpdate)
                    uniqueNodes.set((0, utils_1.getNodeKey)(node), node);
            }
            const nodesToUpdate = Array.from(uniqueNodes.values());
            promises.push(this._getVariablesValues(url, nodesToUpdate));
        }
        return Promise.all(promises).then((result) => {
            const opcNodeObj = {};
            // result is an array of arrays, we need to flatten it and classify by device id
            for (let index = 0; index < result.length; index++) {
                for (const opcNode of result[index]) {
                    if (!opcNode || !opcNode.nodeId)
                        continue; // skip if no nodeId
                    const key = this._getServerNodeKey(urls[index], (0, utils_1.getNodeKey)(opcNode));
                    const device = this.idNetworkToSpinalDevice.get(key);
                    if (!device)
                        continue;
                    const deviceId = device.deviceInfo.id;
                    if (!opcNodeObj[deviceId])
                        opcNodeObj[deviceId] = [];
                    opcNodeObj[deviceId].push(opcNode);
                }
            }
            return opcNodeObj;
        });
    }
    async _getVariablesValues(endpointUrl, variableNodes) {
        try {
            if (!Array.isArray(variableNodes))
                variableNodes = [variableNodes];
            const opcuaService = OPCUAFactory_1.default.getOPCUAInstance(endpointUrl);
            await opcuaService.checkAndReestablishConnection();
            const { values, invalidNodeIds } = await opcuaService.readNodeValueWithInvalidNodeIds(variableNodes);
            const staleNodes = variableNodes.filter((node) => invalidNodeIds.has(node?.nodeId?.toString()));
            const refreshedNodes = staleNodes.length ? await opcuaService.getNodesNewInfoByPath(staleNodes) : [];
            const refreshedByKey = new Map(refreshedNodes.map((node) => [(0, utils_1.getNodeKey)(node), node]));
            const result = [];
            for (let index = 0; index < variableNodes.length; index++) {
                const node = variableNodes[index];
                if (invalidNodeIds.has(node?.nodeId?.toString())) {
                    const refreshedNode = refreshedByKey.get((0, utils_1.getNodeKey)(node));
                    if (refreshedNode)
                        result.push(refreshedNode);
                }
                else {
                    result.push({ ...node, value: values[index] });
                }
            }
            return result;
        }
        catch (error) {
            displayLog_1.default.error(`[_getVariablesValues] - Failed to read node values from ${endpointUrl}:`, error);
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
    async monitorWithCov(url, spinalDevice, nodes) {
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
            const opcuaService = OPCUAFactory_1.default.getOPCUAInstance(url);
            await opcuaService.checkAndReestablishConnection();
            const chunked = lodash.chunk(opcNodes, 100);
            await (0, utils_1.executeConcurrently)(chunked, async (itemsChunked) => {
                await opcuaService.monitorItem(itemsChunked, (node, dataValue) => this._monitorCallback(node, dataValue, spinalDevice, isCov), false, (monitorItem) => {
                    const nodeId = monitorItem?.itemToMonitor?.nodeId?.toString();
                    const monitoredItems = this.covItemToMonitoring.get(spinalDevice.deviceInfo.id) || new Map();
                    monitoredItems.set(nodeId, monitorItem);
                    this.covItemToMonitoring.set(spinalDevice.deviceInfo.id, monitoredItems);
                });
            }, 2);
        }
        catch (error) {
            displayLog_1.default.log(`Failed to monitor nodes with COV for device ${spinalDevice.deviceInfo.name} at ${url} due to:`, error);
        }
    }
    _monitorCallback(node, dataValue, spinalDevice, isCov) {
        if (!dataValue || typeof dataValue?.value == "undefined")
            return;
        // const value = ["string", "number", "boolean"].includes(typeof dataValue?.value) ? dataValue?.value : null;
        const value = dataValue?.value ?? null;
        const nodePath = (0, utils_1.getNodeKey)(node);
        const nodeId = node?.nodeId?.toString();
        displayLog_1.default.log(`[COV] - receive COV notif from OPCUA server: ${nodePath} change event ${value}`);
        void Promise.resolve(spinalDevice.updateEndpoints([{ path: nodePath, nodeId: (0, node_opcua_1.coerceNodeId)(nodeId), value: { value: value, dataType: typeof value } }], isCov)).catch((error) => {
            displayLog_1.default.error(`[COV] - failed to update ${nodePath}:`, error);
        });
    }
}
const spinalMonitoring = new SpinalMonitoring();
exports.spinalMonitoring = spinalMonitoring;
spinalMonitoring.init();
exports.default = spinalMonitoring;
//# sourceMappingURL=SpinalMonitoring.js.map