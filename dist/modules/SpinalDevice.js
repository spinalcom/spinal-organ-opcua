"use strict";
/*
 * Copyright 2021 SpinalCom - www.spinalcom.com
 *
 * This file is part of SpinalCore.
 *
 * Please read all of the following terms and conditions
 * of the Free Software license Agreement ("Agreement")
 * carefully.
 *
 * This Agreement is a legally binding contract between
 * the Licensee (as defined below) and SpinalCom that
 * sets forth the terms and conditions that govern your
 * use of the Program. By installing and/or using the
 * Program, you agree to abide by all the terms and
 * conditions stated or referenced herein.
 *
 * If you do not agree to abide by these terms and
 * conditions, do not demonstrate your acceptance and do
 * not install or use the Program.
 * You should have received a copy of the license along
 * with this file. If not, see
 * <http://resources.spinalcom.com/licenses.pdf>.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SpinalDevice = void 0;
const spinal_model_bmsnetwork_1 = require("spinal-model-bmsnetwork");
const events_1 = require("events");
const node_opcua_client_1 = require("node-opcua-client");
const node_opcua_1 = require("node-opcua");
const spinal_model_timeseries_1 = require("spinal-model-timeseries");
const spinal_env_viewer_graph_service_1 = require("spinal-env-viewer-graph-service");
const utils_1 = require("../utils/utils");
const profile_service_1 = require("../utils/profile_service");
const displayLog_1 = __importDefault(require("../utils/displayLog"));
const securityMode = node_opcua_client_1.MessageSecurityMode["None"];
const securityPolicy = node_opcua_client_1.SecurityPolicy["None"];
const userIdentity = { type: node_opcua_1.UserTokenType.Anonymous };
class SpinalDevice extends events_1.EventEmitter {
    constructor(server, context, network, device, spinalListenerModel, profileId) {
        super();
        this.isInit = false;
        this.profileId = null;
        this.nodes = {};
        this.endpoints = {};
        this._browseHistoryQueue = []; // Queue for breadth-first traversal of the node tree
        this._updateQueue = []; // Queue for nodes that need to be updated
        this.spinalServiceTimeseries = new spinal_model_timeseries_1.SpinalServiceTimeseries();
        this.server = server;
        this.context = context;
        this.network = network;
        this.device = device;
        this.deviceInfo = device.info.get();
        this.spinalListenerModel = spinalListenerModel;
        this.profileId = profileId;
        this._browseHistoryQueue = [device]; // Initialize the queue with the root device node
        this._listenToProfileUpdate();
    }
    async init() {
        if (this.isInit)
            return;
        if (this.initPromise)
            return this.initPromise;
        this.initPromise = (async () => {
            try {
                displayLog_1.default.log(`[SpinalDevice] - initializing device ${this.deviceInfo.name} with profile ${this.profileId}`);
                this._checkInitAndUpdate();
                const result = await this._collectGraphData();
                this.isInit = true;
                displayLog_1.default.log(`[SpinalDevice] - device ${this.deviceInfo.name} initialized with ${Object.keys(this.endpoints).length} endpoints`);
                return result;
            }
            catch (error) {
                displayLog_1.default.error(`[SpinalDevice] - failed to init device ${this.deviceInfo.name} due to error: ${error.message}`);
                return undefined;
            }
            finally {
                this.initPromise = undefined;
            }
        })();
        return this.initPromise;
    }
    updateEndpoints(nodes, isCov = false) {
        if (this.isInit)
            return this.updateEndpointsDirectly(nodes, isCov);
        displayLog_1.default.log(`[SpinalDevice] - ${this.deviceInfo.name} not initialized yet, the update will be queued and executed after initialization`);
        this._updateQueue.push({ nodes, isCov, date: Date.now() });
    }
    async updateEndpointsDirectly(nodes, isCov = false, date = null) {
        const batchSize = 25;
        try {
            for (let i = 0; i < nodes.length; i += batchSize) {
                const batch = nodes.slice(i, i + batchSize);
                await Promise.all(batch.map(async (opcNode) => {
                    const key = (0, utils_1.getNodeKey)(opcNode);
                    const spinalnode = await this._getEndpoint(key);
                    if (!spinalnode) {
                        displayLog_1.default.warn(`[SpinalDevice] - endpoint ${key} not found in device ${this.deviceInfo.name}`);
                        return;
                    }
                    await this._updateNodeInfo(opcNode, spinalnode);
                    await this._updateEndpointInGraph(spinalnode, opcNode.value?.value, isCov, date);
                }));
            }
            if (!isCov)
                displayLog_1.default.log(`[SpinalDevice] - device ${this.deviceInfo.name} updated`);
        }
        catch (error) {
            displayLog_1.default.error(`[SpinalDevice] - failed to update device ${this.deviceInfo.name}:`, error);
            throw error;
        }
    }
    stopMonitoring() {
        this.spinalListenerModel.monitored.set(false);
    }
    startMonitoring() {
        this.spinalListenerModel.monitored.set(true);
    }
    restartMonitoring() {
        this.stopMonitoring();
        setTimeout(() => {
            this.startMonitoring();
        }, 1000);
    }
    /////////////////////////////////////////////////////////////////////////
    //						PRIVATES METHODS
    /////////////////////////////////////////////////////////////////////////
    async _updateEndpointInGraph(endpointNode, value, cov = false, date = null) {
        try {
            if (value === null)
                value = "null";
            const saveTimeSeries = this.spinalListenerModel?.saveTimeSeries?.get();
            const element = await endpointNode.getElement(true);
            if (!element)
                return false;
            // element.mod_attr("currentValue", value);
            if (typeof element.currentValue === "undefined")
                element.add_attr({ currentValue: value });
            else
                element.currentValue.set(value);
            // avertir du changement de valeur, le log du cov est fait dans son callback
            const prefix = cov ? "[COV]" : "[PULLING]";
            displayLog_1.default.log(`${prefix} - Updating [${endpointNode.info?.path?.get().replace("/Objects", "")}] in graph, value :`, value);
            if (saveTimeSeries && (typeof value === "boolean" || !isNaN(value)))
                await this._saveTimeSeries(endpointNode, value, date);
            return true;
        }
        catch (error) {
            displayLog_1.default.error(error);
            return false;
        }
    }
    async _saveTimeSeries(endpointNode, value, date = null) {
        spinal_env_viewer_graph_service_1.SpinalGraphService._addNode(endpointNode);
        if (!date)
            return this.spinalServiceTimeseries.pushFromEndpoint(endpointNode.getId().get(), value);
        return this.spinalServiceTimeseries.insertFromEndpoint(endpointNode.getId().get(), value, date);
    }
    async _updateNodeInfo(opcNode, spinalNode) {
        if (opcNode?.displayName) {
            const name = opcNode.displayName || opcNode.browseName;
            spinalNode.info?.displayName?.set(name);
            spinalNode.info?.name?.set(name);
        }
        if (opcNode?.browseName) {
            const name = opcNode.browseName || opcNode.displayName;
            spinalNode.info?.browseName?.set(name);
        }
        if (opcNode?.nodeId) {
            spinalNode.info?.idNetwork?.set(opcNode?.nodeId?.toString());
        }
    }
    async _getEndpoint(id) {
        return this.endpoints[id] || this.nodes[id] || this._findNodeInTree(id);
    }
    async _findNodeInTree(id) {
        const existingNode = this.nodes[id];
        if (existingNode) {
            return existingNode;
        }
        let queue = [...this._browseHistoryQueue]; // Start with the root device node
        const visited = new Set();
        const batchSize = 50;
        while (queue.length > 0) {
            const currentBatch = queue.splice(0, batchSize);
            const childrenResults = await Promise.all(currentBatch.map((node) => node.getChildrenInContext(this.context)));
            for (const children of childrenResults) {
                for (const child of children) {
                    const info = child.info.get();
                    const key = (0, utils_1.getNodeKey)(info);
                    if (visited.has(key)) {
                        continue;
                    }
                    visited.add(key);
                    this.addNode(key, child);
                    if (key === id) {
                        this._browseHistoryQueue = queue;
                        return child;
                    }
                    queue.push(child);
                }
            }
            this._browseHistoryQueue = queue;
        }
        return undefined; // Return undefined if not found after traversing the entire tree
    }
    addNode(key, node) {
        const type = node.getType().get();
        if (key)
            this.nodes[key] = node;
        if (key && type === spinal_model_bmsnetwork_1.SpinalBmsEndpoint.nodeTypeName)
            this.endpoints[key] = node;
    }
    _listenToProfileUpdate() {
        profile_service_1.OPCUAProfileService.getInstance().on(profile_service_1.PROFILE_UPDATE_EVENT, ({ profileId }) => {
            if (profileId === this.profileId) {
                displayLog_1.default.log(`[SpinalDevice] - profile ${profileId} updated, restarting monitoring for device ${this.deviceInfo.name}`);
                this.restartMonitoring();
            }
        });
    }
    async _collectGraphData() {
        let queue = [this.device]; // Start with the root device node
        const visited = new Set();
        const batchSize = 50;
        const allNodes = [];
        while (queue.length > 0) {
            const currentBatch = queue.splice(0, batchSize);
            const childrenResults = await Promise.all(currentBatch.map((node) => node.getChildrenInContext(this.context)));
            for (const children of childrenResults) {
                for (const child of children) {
                    const info = child.info.get();
                    const key = (0, utils_1.getNodeKey)(info);
                    if (visited.has(key)) {
                        continue;
                    }
                    visited.add(key);
                    allNodes.push(child);
                    this.addNode(key, child);
                    queue.push(child);
                }
            }
            this._browseHistoryQueue = queue;
        }
        return allNodes; // Return all collected nodes
    }
    async _checkInitAndUpdate() {
        const waitInitProm = new Promise((resolve, reject) => {
            const initFinished = () => {
                if (!this.isInit) {
                    setTimeout(initFinished, 1000);
                    return;
                }
                resolve(true);
            };
            initFinished();
        });
        return waitInitProm.then(() => {
            const promises = this._updateQueue.map(({ nodes, isCov, date }) => this.updateEndpointsDirectly(nodes, isCov, date));
            this._updateQueue = [];
            return Promise.all(promises);
        });
    }
}
exports.SpinalDevice = SpinalDevice;
//# sourceMappingURL=SpinalDevice.js.map