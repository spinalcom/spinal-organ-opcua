"use strict";
var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.spinalMonitoring = void 0;
const priority_queue_1 = require("@datastructures-js/priority-queue");
const SpinalQueuing_1 = require("../utils/SpinalQueuing");
const lodash = require("lodash");
const SpinalNetworkUtils_1 = require("../utils/SpinalNetworkUtils");
const node_opcua_1 = require("node-opcua");
const Functions_1 = require("../utils/Functions");
const utils_1 = require("../utils/utils");
const OPCUAFactory_1 = require("../utils/OPCUAFactory");
const profile_service_1 = require("../utils/profile_service");
const displayLog_1 = require("../utils/displayLog");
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
    addToDeviceToMonitorQueue(spinalListenerModel) {
        return __awaiter(this, void 0, void 0, function* () {
            this.devicesToMonitorQueue.addToQueue(spinalListenerModel);
        });
    }
    init() {
        this.devicesToMonitorQueue.on("start", () => this.startDeviceInitialisation());
        this.monitoringMapQueue.on("start", () => __awaiter(this, void 0, void 0, function* () { return this._addAllDeviceDataToMaps(); }));
    }
    startDeviceInitialisation() {
        return __awaiter(this, void 0, void 0, function* () {
            if (this.initializationPromise)
                return this.initializationPromise;
            this.initializationPromise = this._drainDeviceInitialisation().finally(() => {
                this.initializationPromise = undefined;
            });
            return this.initializationPromise;
        });
    }
    _drainDeviceInitialisation() {
        return __awaiter(this, void 0, void 0, function* () {
            while (!this.devicesToMonitorQueue.isEmpty()) {
                const modelInQueue = this.devicesToMonitorQueue.getQueue(); // get all models as array
                this.devicesToMonitorQueue.refresh(); // clear the queue
                displayLog_1.default.log(`${modelInQueue.length} devices found, start formatting and binding`);
                const devices = yield this.initAllListenersModels(modelInQueue);
                yield this._bindDevices(devices);
            }
            if (!this.isProcessing) {
                this.isProcessing = true;
                void this.startMonitoring();
            }
        });
    }
    initAllListenersModels(spinalListenerModels) {
        return __awaiter(this, void 0, void 0, function* () {
            return this.spinalNetworkUtils.initAllListenersModels(spinalListenerModels);
        });
    }
    startMonitoring() {
        return __awaiter(this, void 0, void 0, function* () {
            let p = true;
            while (p) {
                if (this.priorityQueue.isEmpty()) {
                    yield this.waitFct(100);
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
                    yield this.waitFct(Math.min(priority - Date.now(), 250));
                    continue;
                }
                yield this.updateData(data, intervalData.interval, priority);
            }
        });
    }
    updateData(data, interval, date) {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                // if a date is provided, we wait for the next update
                if (date && Date.now() < date) {
                    displayLog_1.default.log(`waiting ${(date - Date.now()) / 1000}s, for the next update`);
                    yield this.waitFct(date - Date.now());
                }
                const valuesObj = yield this._getOPCValues(data);
                const deviceIds = Object.keys(valuesObj);
                yield (0, utils_1.executeConcurrently)(deviceIds, (deviceId) => __awaiter(this, void 0, void 0, function* () {
                    var _a;
                    yield ((_a = this.spinalDevicesStore.get(deviceId)) === null || _a === void 0 ? void 0 : _a.updateEndpoints(valuesObj[deviceId]));
                }), 8);
                // this.priorityQueue.enqueue({ interval }, Date.now() + interval);
            }
            catch (error) {
                displayLog_1.default.error(error);
            }
            finally {
                this.priorityQueue.enqueue({ interval }, Number(interval) + Date.now());
            }
        });
    }
    _bindDevices(devices) {
        displayLog_1.default.log(`Binding devices to their respective models and profiles...`);
        for (const spinalDevice of devices) {
            this.spinalDevicesStore.set(spinalDevice.deviceInfo.id, spinalDevice); // save the device in the map to be able to retrieve it later
            const spinalModel = spinalDevice.spinalListenerModel;
            const profile = spinalDevice.profileId;
            spinalModel.monitored.bind(() => __awaiter(this, void 0, void 0, function* () {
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
                yield spinalDevice.init();
                this.monitoringMapQueue.addToQueue({ url, spinalDevice, profile });
                // await this._addDeviceDataToMaps(url, spinalDevice, profile);
            }));
        }
    }
    _addAllDeviceDataToMaps() {
        return __awaiter(this, void 0, void 0, function* () {
            const queueData = this.monitoringMapQueue.getQueue(); // get all models as array
            this.monitoringMapQueue.refresh(); // clear the queue
            yield (0, utils_1.executeConcurrently)(queueData, ({ url, spinalDevice }) => __awaiter(this, void 0, void 0, function* () {
                const profileData = profile_service_1.OPCUAProfileService.getInstance().getProfile(spinalDevice.profileId || "");
                if (!profileData) {
                    displayLog_1.default.warn(`Profile data not found for device ${spinalDevice.deviceInfo.name} with profileId ${spinalDevice.profileId}`);
                    return;
                }
                yield this._addDeviceDataToMaps(url, spinalDevice, profileData);
            }), 5);
        });
    }
    _addDeviceDataToMaps(url, spinalDevice, profile) {
        var _a;
        return __awaiter(this, void 0, void 0, function* () {
            const covGroups = [];
            for (const intervalData of profile.intervals) {
                if (isNaN(intervalData.value) || !((_a = intervalData.children) === null || _a === void 0 ? void 0 : _a.length))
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
            yield (0, utils_1.executeConcurrently)(covGroups, (nodes) => this.monitorWithCov(url, spinalDevice, nodes), 2);
        });
    }
    _addItemTointervalMap(url, spinalDevice, intervalData) {
        var _a;
        const interval = Number(intervalData.value);
        if (isNaN(interval) || !((_a = intervalData.children) === null || _a === void 0 ? void 0 : _a.length))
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
                    var _a;
                    if (entry.id !== deviceId)
                        return true;
                    for (const node of entry.nodeToUpdate) {
                        const nodeKey = this._getServerNodeKey(url, (0, utils_1.getNodeKey)(node));
                        if (((_a = this.idNetworkToSpinalDevice.get(nodeKey)) === null || _a === void 0 ? void 0 : _a.deviceInfo.id) === deviceId)
                            this.idNetworkToSpinalDevice.delete(nodeKey);
                    }
                    return false;
                });
                this.intervalTimesMap.set(key, valueObj);
            }
            //    this.intervalTimesMap.set(key, value.filter(el => el.id !== deviceId));
        });
    }
    _stopCovItems(deviceId) {
        return __awaiter(this, void 0, void 0, function* () {
            const monitoredItems = this.covItemToMonitoring.get(deviceId);
            if (!monitoredItems)
                return;
            const promises = Array.from(monitoredItems.entries()).map(([nodeId, item]) => __awaiter(this, void 0, void 0, function* () {
                try {
                    yield item.terminate();
                    monitoredItems.delete(nodeId);
                }
                catch (error) { }
            }));
            yield Promise.all(promises);
            if (monitoredItems.size === 0)
                this.covItemToMonitoring.delete(deviceId);
        });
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
    _getVariablesValues(endpointUrl, variableNodes) {
        var _a;
        return __awaiter(this, void 0, void 0, function* () {
            try {
                if (!Array.isArray(variableNodes))
                    variableNodes = [variableNodes];
                const opcuaService = OPCUAFactory_1.default.getOPCUAInstance(endpointUrl);
                yield opcuaService.checkAndReestablishConnection();
                const { values, invalidNodeIds } = yield opcuaService.readNodeValueWithInvalidNodeIds(variableNodes);
                const staleNodes = variableNodes.filter((node) => { var _a; return invalidNodeIds.has((_a = node === null || node === void 0 ? void 0 : node.nodeId) === null || _a === void 0 ? void 0 : _a.toString()); });
                const refreshedNodes = staleNodes.length ? yield opcuaService.getNodesNewInfoByPath(staleNodes) : [];
                const refreshedByKey = new Map(refreshedNodes.map((node) => [(0, utils_1.getNodeKey)(node), node]));
                const result = [];
                for (let index = 0; index < variableNodes.length; index++) {
                    const node = variableNodes[index];
                    if (invalidNodeIds.has((_a = node === null || node === void 0 ? void 0 : node.nodeId) === null || _a === void 0 ? void 0 : _a.toString())) {
                        const refreshedNode = refreshedByKey.get((0, utils_1.getNodeKey)(node));
                        if (refreshedNode)
                            result.push(refreshedNode);
                    }
                    else {
                        result.push(Object.assign(Object.assign({}, node), { value: values[index] }));
                    }
                }
                return result;
            }
            catch (error) {
                displayLog_1.default.error(`[_getVariablesValues] - Failed to read node values from ${endpointUrl}:`, error);
                return [];
            }
        });
    }
    // private _updateProfile(profileId: string, devicesIds: string[]) {
    // 	return devicesIds.map((deviceId) => {
    // 		const device = this.spinalDevicesStore.get(deviceId);
    // 		if (!device) return;
    // 		device.restartMonitoring();
    // 	});
    // }
    monitorWithCov(url, spinalDevice, nodes) {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                // spinalLog.log(`Monitoring ${nodes.length} nodes with COV for device ${spinalDevice.deviceInfo.name} at ${url}`);
                const isCov = true;
                // const idsToPaths: { [key: string]: string } = {};
                const opcNodes = yield this._getVariablesValues(url, nodes);
                yield spinalDevice.updateEndpoints(opcNodes, isCov); // update the endpoints node with the new values (name, path, value)
                // // get new ids from opcNodes and save the path to be able to retrieve it later
                // const ids = opcNodes.map((el) => {
                //     const nodeId = el?.nodeId?.toString();
                //     idsToPaths[nodeId] = normalizePath(el.path || "") || nodeId; // save the path to be able to retrieve it later
                //     return nodeId;
                // });
                // connect to the OPCUA server and monitor the items
                const opcuaService = OPCUAFactory_1.default.getOPCUAInstance(url);
                yield opcuaService.checkAndReestablishConnection();
                const chunked = lodash.chunk(opcNodes, 100);
                yield (0, utils_1.executeConcurrently)(chunked, (itemsChunked) => __awaiter(this, void 0, void 0, function* () {
                    yield opcuaService.monitorItem(itemsChunked, (node, dataValue) => this._monitorCallback(node, dataValue, spinalDevice, isCov), false, (monitorItem) => {
                        var _a, _b;
                        const nodeId = (_b = (_a = monitorItem === null || monitorItem === void 0 ? void 0 : monitorItem.itemToMonitor) === null || _a === void 0 ? void 0 : _a.nodeId) === null || _b === void 0 ? void 0 : _b.toString();
                        const monitoredItems = this.covItemToMonitoring.get(spinalDevice.deviceInfo.id) || new Map();
                        monitoredItems.set(nodeId, monitorItem);
                        this.covItemToMonitoring.set(spinalDevice.deviceInfo.id, monitoredItems);
                    });
                }), 2);
            }
            catch (error) {
                displayLog_1.default.log(`Failed to monitor nodes with COV for device ${spinalDevice.deviceInfo.name} at ${url} due to:`, error);
            }
        });
    }
    _monitorCallback(node, dataValue, spinalDevice, isCov) {
        var _a, _b;
        if (!dataValue || typeof (dataValue === null || dataValue === void 0 ? void 0 : dataValue.value) == "undefined")
            return;
        // const value = ["string", "number", "boolean"].includes(typeof dataValue?.value) ? dataValue?.value : null;
        const value = (_a = dataValue === null || dataValue === void 0 ? void 0 : dataValue.value) !== null && _a !== void 0 ? _a : null;
        const nodePath = (0, utils_1.getNodeKey)(node);
        const nodeId = (_b = node === null || node === void 0 ? void 0 : node.nodeId) === null || _b === void 0 ? void 0 : _b.toString();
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