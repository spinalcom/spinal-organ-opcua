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
exports.discover = void 0;
const events_1 = require("events");
const node_opcua_1 = require("node-opcua");
const spinal_model_opcua_1 = require("spinal-model-opcua");
const transformTreeToGraph_1 = require("../utils/transformTreeToGraph");
const Functions_1 = require("../utils/Functions");
const addNetworkToGraph_1 = require("../utils/addNetworkToGraph");
const OPCUAService_1 = require("../utils/OPCUAService");
const discoveringProcessStore_1 = require("../utils/discoveringProcessStore");
const utils_1 = require("../utils/utils");
const SpinalQueuing_1 = require("../utils/SpinalQueuing");
const OPCUAFactory_1 = require("../utils/OPCUAFactory");
const displayLog_1 = require("../utils/displayLog");
// import * as testJSON from "./test.json";
const userIdentity = { type: node_opcua_1.UserTokenType.Anonymous };
class SpinalDiscover extends events_1.EventEmitter {
    constructor() {
        super();
        this._discoverQueue = new SpinalQueuing_1.SpinalQueuing();
        this._isProcess = false;
        this.listenEvent();
    }
    listenEvent() {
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
    addToQueue(model) {
        this._discoverQueue.addToQueue(model);
    }
    _discoverNext() {
        return __awaiter(this, void 0, void 0, function* () {
            if (!this._discoverQueue.isEmpty()) {
                const model = this._discoverQueue.dequeue();
                yield this._bindDiscoverModel(model);
                model.changeState(spinal_model_opcua_1.OPCUA_ORGAN_STATES.discovering);
                this.emit("next");
            }
            else {
                this._isProcess = false;
            }
        });
    }
    _bindDiscoverModel(model) {
        const processBind = model.state.bind(() => __awaiter(this, void 0, void 0, function* () {
            const state = model.state.get();
            switch (state) {
                case spinal_model_opcua_1.OPCUA_ORGAN_STATES.discovering:
                    yield this._discoverDevices(model);
                    break;
                case spinal_model_opcua_1.OPCUA_ORGAN_STATES.readyToCreate:
                    this._createNetworkTreeInGraph(model);
                    break;
                case spinal_model_opcua_1.OPCUA_ORGAN_STATES.error:
                case spinal_model_opcua_1.OPCUA_ORGAN_STATES.timeout:
                    break;
            }
        }));
    }
    _discoverDevices(model) {
        var _a, _b;
        return __awaiter(this, void 0, void 0, function* () {
            try {
                const { failedServers, discovered, connectionFailed } = yield this._fetchServerDiscovery(model);
                const retryConnectionFailed = yield this._retryFailedServerDiscovery(failedServers, model, discovered);
                if ((0, utils_1.discoverIsCancelled)(model))
                    return;
                if (discovered.length === 0 && (connectionFailed || retryConnectionFailed)) {
                    model.changeState(spinal_model_opcua_1.OPCUA_ORGAN_STATES.timeout);
                    return;
                }
                if (discovered.length === 0)
                    throw "No Device found";
                const trees = this._buildTreesByGatewayPaths(discovered);
                yield model.setTreeDiscovered({ nodeId: "root", displayName: "Root", children: trees });
                displayLog_1.default.log(`${(_b = (_a = model.network) === null || _a === void 0 ? void 0 : _a.name) === null || _b === void 0 ? void 0 : _b.get()} discovered !!`);
                model.changeState(spinal_model_opcua_1.OPCUA_ORGAN_STATES.discovered);
                return trees;
            }
            catch (error) {
                console.error(error);
                model.changeState(spinal_model_opcua_1.OPCUA_ORGAN_STATES.error);
            }
        });
    }
    _retryFailedServerDiscovery(failedPlans, model, discovered) {
        return __awaiter(this, void 0, void 0, function* () {
            let connectionFailed = false;
            yield (0, utils_1.executeConcurrently)(failedPlans, (plan) => __awaiter(this, void 0, void 0, function* () {
                if ((0, utils_1.discoverIsCancelled)(model))
                    return;
                try {
                    const tree = yield this._discoverDevice(plan.server, model, plan.rootPath);
                    if (!tree)
                        throw new Error("No tree discovered");
                    discovered.push(tree);
                    this._incrementProgress(model.progress.finished, plan.coveredGateways.length);
                }
                catch (error) {
                    if (error instanceof OPCUAService_1.OPCUAConnectionError)
                        connectionFailed = true;
                    displayLog_1.default.warn(`[${plan.url}] discovery retry failed for ${plan.rootPath}: "${error instanceof Error ? error.message : String(error)}"`);
                    this._incrementProgress(model.progress.failed, plan.coveredGateways.length);
                }
            }), 3);
            return connectionFailed;
        });
    }
    _fetchServerDiscovery(model) {
        return __awaiter(this, void 0, void 0, function* () {
            const servers = model.network.gateways;
            const serverArr = Array.from(servers);
            const plans = this._buildDiscoveryPlans(serverArr);
            const discovered = [];
            const promises = plans.map((plan) => __awaiter(this, void 0, void 0, function* () {
                const tree = yield this._discoverDevice(plan.server, model, plan.rootPath);
                if (!tree)
                    throw new Error("No tree discovered");
                this._incrementProgress(model.progress.finished, plan.coveredGateways.length);
                return tree;
            }));
            const parallelResults = yield Promise.allSettled(promises);
            const failedPlans = [];
            let connectionFailed = false;
            for (let index = 0; index < parallelResults.length; index++) {
                const result = parallelResults[index];
                const plan = plans[index];
                if (result.status === "fulfilled") {
                    discovered.push(result.value);
                }
                else if (result.reason instanceof OPCUAService_1.OPCUAConnectionError) {
                    connectionFailed = true;
                    displayLog_1.default.warn(`[${plan.url}] connection failed for ${plan.rootPath}; skipping retry: "${result.reason.message}"`);
                    this._incrementProgress(model.progress.failed, plan.coveredGateways.length);
                }
                else {
                    failedPlans.push(plan);
                    displayLog_1.default.warn(`[${plan.url}] discovery failed for ${plan.rootPath}, will retry: "${result.reason instanceof Error ? result.reason.message : String(result.reason)}"`);
                }
            }
            return { failedServers: failedPlans, discovered, connectionFailed };
        });
    }
    _discoverDevice(server, model, rootPath) {
        return __awaiter(this, void 0, void 0, function* () {
            const discoverResult = yield this._getOPCUATree(server, model, rootPath);
            if (!discoverResult)
                return;
            return discoverResult.tree;
        });
    }
    _buildDiscoveryPlans(gateways) {
        const testMode = this._isTestMode();
        const requests = gateways.map((gateway) => {
            const server = gateway.get();
            return {
                gateway,
                server,
                url: (0, Functions_1.getServerUrl)(server),
                gatewayKey: this._getGatewayKey(server),
                rootPath: this._getRootPath(server),
            };
        });
        const cachedPlansByKey = new Map();
        const requestsByGateway = new Map();
        for (const request of requests) {
            const discoveryCacheKey = (0, utils_1.getDiscoveryCacheKey)(request.url, request.rootPath);
            if (testMode) {
                const existingPlan = cachedPlansByKey.get(discoveryCacheKey);
                if (existingPlan) {
                    existingPlan.coveredGateways.push(request.gateway);
                }
                else {
                    cachedPlansByKey.set(discoveryCacheKey, {
                        server: Object.assign(Object.assign({}, request.server), { entryPoint: request.rootPath, useLastResult: true }),
                        url: request.url,
                        rootPath: request.rootPath,
                        coveredGateways: [request.gateway],
                    });
                }
                const cacheStatus = discoveringProcessStore_1.default.fileExist(discoveryCacheKey) ? "found" : "missing";
                displayLog_1.default.log(`[TEST MODE] [${request.url}] cache ${cacheStatus} for ${request.rootPath}`);
                continue;
            }
            const canUseLastResult = request.server.useLastResult === true
                && discoveringProcessStore_1.default.fileExist(discoveryCacheKey);
            if (canUseLastResult) {
                const existingPlan = cachedPlansByKey.get(discoveryCacheKey);
                if (existingPlan) {
                    existingPlan.coveredGateways.push(request.gateway);
                }
                else {
                    cachedPlansByKey.set(discoveryCacheKey, {
                        server: Object.assign(Object.assign({}, request.server), { entryPoint: request.rootPath, useLastResult: true }),
                        url: request.url,
                        rootPath: request.rootPath,
                        coveredGateways: [request.gateway],
                    });
                }
                displayLog_1.default.log(`[${request.url}] cached result found for ${request.rootPath}; path kept outside grouping`);
                continue;
            }
            if (request.server.useLastResult === true) {
                displayLog_1.default.log(`[${request.url}] no cached result for ${request.rootPath}; path will be grouped and rediscovered`);
            }
            const groupedRequests = requestsByGateway.get(request.gatewayKey) || [];
            groupedRequests.push(request);
            requestsByGateway.set(request.gatewayKey, groupedRequests);
        }
        const groupedPlans = Array.from(requestsByGateway.values()).map((groupedRequests) => {
            const rootPath = (0, utils_1.getDeepestCommonPath)(groupedRequests.map((request) => request.rootPath));
            const firstRequest = groupedRequests[0];
            const url = firstRequest.url;
            const server = Object.assign(Object.assign({}, firstRequest.server), { entryPoint: rootPath, useLastResult: false });
            displayLog_1.default.log(`[${url}] ${groupedRequests.length} path(s) grouped; discovery root: ${rootPath}`);
            return {
                server,
                url,
                rootPath,
                coveredGateways: groupedRequests.map((request) => request.gateway),
            };
        });
        return [...cachedPlansByKey.values(), ...groupedPlans];
    }
    _getGatewayKey(server) {
        const address = String(server.address || "").trim().toLowerCase();
        const port = String(server.port || "").trim();
        const endpoint = (0, utils_1.normalizePath)(`/${server.endpoint || ""}`).replace(/^\/|\/$/g, "");
        return JSON.stringify([address, port, endpoint]);
    }
    _getRootPath(server) {
        const entryPoint = (0, utils_1.normalizePath)(`/${server.entryPoint || "Objects"}`);
        const parts = this._getPathParts(entryPoint);
        if (parts.length === 0)
            return "/Objects";
        const configuredDepth = server.depth == null || server.depth === "" ? -1 : Number(server.depth);
        const requestedIndex = Number.isFinite(configuredDepth) ? Math.trunc(configuredDepth) : -1;
        const rootIndex = requestedIndex === -1 ? parts.length - 1 : requestedIndex;
        if (rootIndex < 0 || rootIndex >= parts.length) {
            displayLog_1.default.warn(`[${(0, Functions_1.getServerUrl)(server)}] invalid depth ${server.depth}; using the last path segment`);
            return `/${parts.join("/")}`;
        }
        return `/${parts.slice(0, rootIndex + 1).join("/")}`;
    }
    _getPathParts(path) {
        return (0, utils_1.normalizePath)(path).split("/").filter(Boolean);
    }
    _incrementProgress(counter, amount) {
        counter.set(counter.get() + amount);
    }
    askToContinueDiscovery(model) {
        return new Promise((resolve, reject) => {
            try {
                model.changeChoice(spinal_model_opcua_1.OPCUA_ORGAN_USER_CHOICE.noChoice);
                let proccessId = model.askResponse.bind(() => {
                    const res = model.askResponse.get();
                    if (![spinal_model_opcua_1.OPCUA_ORGAN_USER_CHOICE.yes, spinal_model_opcua_1.OPCUA_ORGAN_USER_CHOICE.no].includes(res))
                        return;
                    const choice = model.askResponse.get() === spinal_model_opcua_1.OPCUA_ORGAN_USER_CHOICE.yes;
                    model.ask.set(false);
                    model.askResponse.unbind(proccessId);
                    resolve(choice);
                }, false);
                model.ask.set(true);
                model.changeState(spinal_model_opcua_1.OPCUA_ORGAN_STATES.pending);
            }
            catch (error) {
                reject(error);
            }
        });
    }
    _getOPCUATree(server, model, rootPath) {
        return __awaiter(this, void 0, void 0, function* () {
            const _url = (0, Functions_1.getServerUrl)(server);
            const entryPointPath = rootPath || this._getRootPath(server);
            const discoveryCacheKey = (0, utils_1.getDiscoveryCacheKey)(_url, entryPointPath);
            if (this._isTestMode()) {
                displayLog_1.default.log(`[TEST MODE] [${server.address}] loading ${entryPointPath} from discover.db without OPC UA connection`);
                return this._getCachedDiscovery(discoveryCacheKey, server, entryPointPath);
            }
            let useLastResult = (server === null || server === void 0 ? void 0 : server.useLastResult) || false;
            if (useLastResult && !discoveringProcessStore_1.default.fileExist(discoveryCacheKey))
                useLastResult = false;
            displayLog_1.default.log("discovering", server.address, useLastResult ? "using last result" : "starting from scratch");
            const opcuaService = OPCUAFactory_1.default.getOPCUAInstance(_url, model);
            const discoverTree = (reuseLastResult) => __awaiter(this, void 0, void 0, function* () {
                const options = {
                    useLastResult: reuseLastResult,
                    useBroadCast: true,
                    entryPointPath,
                    connectionTimeoutMs: this._getDiscoveryConnectionTimeout(),
                };
                const result = yield opcuaService.getTree(options);
                if (!result || !result.tree || !result.tree.children)
                    throw new Error("No tree discovered");
                result.tree.server = server;
                return result;
            });
            try {
                return yield discoverTree(useLastResult);
            }
            catch (error) {
                if (useLastResult && !(error instanceof OPCUAService_1.OPCUAConnectionError)) {
                    displayLog_1.default.warn(`[${server.address}] saved discovery is unusable for ${entryPointPath}; restarting from scratch: `
                        + `"${error instanceof Error ? error.message : String(error)}"`);
                    try {
                        return yield discoverTree(false);
                    }
                    catch (freshDiscoveryError) {
                        displayLog_1.default.warn(`[${server.address}] fresh discovery failed for ${entryPointPath}: `
                            + `"${freshDiscoveryError instanceof Error ? freshDiscoveryError.message : String(freshDiscoveryError)}"`);
                        throw freshDiscoveryError;
                    }
                }
                displayLog_1.default.warn(`[${server.address}] discovery failed for ${entryPointPath}: `
                    + `"${error instanceof Error ? error.message : String(error)}"`);
                throw error;
            }
            finally {
                // Disable disconnect to keep the connection alive for future operations
                // await opcuaService.disconnect();
            }
        });
    }
    _getCachedDiscovery(discoveryCacheKey, server, entryPointPath) {
        const progress = discoveringProcessStore_1.default.getProgress(discoveryCacheKey);
        if (!progress || !progress.nodesObj || typeof progress.nodesObj !== "object") {
            throw new Error(`[TEST MODE] no saved discovery found for ${entryPointPath}`);
        }
        const nodesObj = progress.nodesObj;
        const variables = [];
        const roots = [];
        for (const key of Object.keys(nodesObj)) {
            const node = nodesObj[key];
            if (!node || typeof node !== "object")
                continue;
            node.children = [];
            if (node.nodeClass === 2 && node.nodeId != null)
                variables.push(node.nodeId.toString());
        }
        for (const key of Object.keys(nodesObj)) {
            const node = nodesObj[key];
            if (!node || typeof node !== "object")
                continue;
            const parent = node.parentId != null ? nodesObj[node.parentId.toString()] : undefined;
            if (parent)
                parent.children.push(node);
            else
                roots.push(node);
        }
        const normalizedEntryPoint = (0, utils_1.normalizePath)(`/${entryPointPath}`);
        const tree = roots.find((node) => (0, utils_1.normalizePath)(node.path || "") === normalizedEntryPoint) || roots[0];
        if (!tree)
            throw new Error(`[TEST MODE] saved discovery is empty for ${entryPointPath}`);
        tree.server = server;
        return { tree, variables };
    }
    _buildTreesByGatewayPaths(discovered) {
        const treesByGateway = new Map();
        for (const tree of discovered) {
            if (!tree.server || !tree.path)
                continue;
            const gatewayKey = this._getGatewayKey(tree.server);
            const gatewayTrees = treesByGateway.get(gatewayKey) || [];
            gatewayTrees.push(tree);
            treesByGateway.set(gatewayKey, gatewayTrees);
        }
        return Array.from(treesByGateway.values()).map((gatewayTrees) => {
            const commonPath = (0, utils_1.getDeepestCommonPath)(gatewayTrees.map((tree) => tree.path));
            const commonParts = this._getPathParts(commonPath);
            const server = gatewayTrees[0].server;
            const root = {
                path: commonPath,
                segment: commonParts[commonParts.length - 1] || "Objects",
                children: new Map(),
            };
            for (const cachedTree of gatewayTrees) {
                const pathParts = this._getPathParts(cachedTree.path);
                let current = root;
                if (pathParts.length === commonParts.length)
                    current.cachedTree = cachedTree;
                for (let index = commonParts.length; index < pathParts.length; index++) {
                    const segment = pathParts[index];
                    const nodePath = `/${pathParts.slice(0, index + 1).join("/")}`;
                    let child = current.children.get(segment);
                    if (!child) {
                        child = { path: nodePath, segment, children: new Map() };
                        current.children.set(segment, child);
                    }
                    current = child;
                    if (index === pathParts.length - 1)
                        current.cachedTree = cachedTree;
                }
            }
            const renderNode = (pathNode) => {
                const node = pathNode.cachedTree || {
                    displayName: pathNode.segment.replace(/^\d+:/, ""),
                    browseName: pathNode.segment,
                    nodeId: (0, node_opcua_1.coerceNodeId)(`ns=0;s=OPCUA_TREE:${pathNode.path}`),
                    nodeClass: node_opcua_1.NodeClass.Object,
                    path: pathNode.path,
                    children: [],
                };
                const children = node.children || [];
                for (const childPathNode of pathNode.children.values()) {
                    const child = renderNode(childPathNode);
                    const existingIndex = children.findIndex((existingChild) => (0, utils_1.normalizePath)(existingChild.path || "") === childPathNode.path);
                    if (existingIndex === -1)
                        children.push(child);
                    else
                        children[existingIndex] = child;
                }
                node.children = children;
                return node;
            };
            const tree = renderNode(root);
            tree.server = server;
            displayLog_1.default.log(`[${(0, Functions_1.getServerUrl)(server)}] tree root: ${tree.displayName}; ${gatewayTrees.length} discovered path(s) merged`);
            return tree;
        });
    }
    _isTestMode() {
        return (0, utils_1.coerceBoolean)(process.env.OPCUA_TEST_MODE);
    }
    _getDiscoveryConnectionTimeout() {
        const configuredTimeout = Number(process.env.OPCUA_DISCOVERY_CONNECTION_TIMEOUT_MS);
        return Number.isFinite(configuredTimeout) && configuredTimeout > 0 ? configuredTimeout : 30000;
    }
    _createNetworkTreeInGraph(model) {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                displayLog_1.default.log("creating networkTree");
                const { protocol, host, port } = (0, utils_1.getConfig)();
                const hubPath = `${protocol}://${host}:${port}`;
                const treeToCreate = yield model.getTreeToCreate(hubPath);
                const context = yield model.getContext();
                const { network, organ } = yield (0, addNetworkToGraph_1.getOrGenNetworkNode)(model, context);
                const dataObject = yield this._getDataByGateway(treeToCreate.children, context, network);
                for (const nodeTocreate of treeToCreate.children) {
                    const serverKey = nodeTocreate.server ? (0, Functions_1.getServerUrl)(nodeTocreate.server) : "";
                    const gatewayData = dataObject[serverKey] || [];
                    if (!gatewayData || gatewayData.length <= 0)
                        continue;
                    const deviceData = gatewayData.find((el) => {
                        var _a, _b;
                        const key = (0, utils_1.getNodeKey)(nodeTocreate);
                        return (0, utils_1.normalizePath)(el.node.path || "") === key || ((_b = (_a = el === null || el === void 0 ? void 0 : el.node) === null || _a === void 0 ? void 0 : _a.nodeId) === null || _b === void 0 ? void 0 : _b.toString()) === key;
                    });
                    if (!deviceData)
                        continue;
                    yield (0, transformTreeToGraph_1._transformTreeToGraphRecursively)(context, nodeTocreate, deviceData.nodesAlreadyCreated, network, deviceData.values);
                }
                yield model.changeState(spinal_model_opcua_1.OPCUA_ORGAN_STATES.created);
                displayLog_1.default.log("network", network.getName().get(), "created !!");
            }
            catch (error) {
                displayLog_1.default.error(error);
                model.changeState(spinal_model_opcua_1.OPCUA_ORGAN_STATES.error);
            }
        });
    }
    _getDataByGateway(nodes, context, network) {
        return __awaiter(this, void 0, void 0, function* () {
            const existingDeviceIndex = (0, transformTreeToGraph_1.createExistingDeviceIndex)(yield network.getChildrenInContext(context));
            const records = nodes
                .filter((node) => !!node.server)
                .map((node) => ({
                node,
                variables: (0, Functions_1.getVariablesList)(node),
                url: (0, Functions_1.getServerUrl)(node.server),
            }));
            const preparedRecords = yield (0, utils_1.executeConcurrently)(records, (record) => __awaiter(this, void 0, void 0, function* () {
                return (Object.assign(Object.assign({}, record), { nodesAlreadyCreated: yield (0, transformTreeToGraph_1.getNodeAlreadyCreated)(context, network, record.node, existingDeviceIndex) }));
            }), 5);
            const recordsByGateway = new Map();
            for (const record of preparedRecords) {
                const gatewayRecords = recordsByGateway.get(record.url) || [];
                gatewayRecords.push(record);
                recordsByGateway.set(record.url, gatewayRecords);
            }
            const gatewayRequests = Array.from(recordsByGateway.entries()).map(([url, gatewayRecords]) => {
                const variablesByKey = new Map();
                for (const record of gatewayRecords) {
                    for (const variable of record.variables) {
                        variablesByKey.set((0, utils_1.getNodeKey)(variable), variable);
                    }
                }
                return { url, records: gatewayRecords, variables: Array.from(variablesByKey.values()) };
            });
            const gatewayResults = yield (0, utils_1.executeConcurrently)(gatewayRequests, ({ url, records: gatewayRecords, variables }) => __awaiter(this, void 0, void 0, function* () {
                const values = yield this._getVariablesValues(url, variables);
                return {
                    url,
                    data: gatewayRecords.map((record) => (Object.assign(Object.assign({}, record), { values }))),
                };
            }), 4);
            const result = {};
            for (const gatewayResult of gatewayResults)
                result[gatewayResult.url] = gatewayResult.data;
            return result;
        });
    }
    _getVariablesValues(url, variables) {
        return __awaiter(this, void 0, void 0, function* () {
            if (this._isTestMode()) {
                const cachedValues = {};
                for (const variable of variables) {
                    if (variable.value == null)
                        continue;
                    cachedValues[(0, utils_1.getNodeKey)(variable)] = variable.value;
                }
                return cachedValues;
            }
            const opcuaService = OPCUAFactory_1.default.getOPCUAInstance(url);
            return opcuaService
                .readNodeValue(variables)
                .then((result) => {
                const obj = {};
                for (let index = 0; index < result.length; index++) {
                    const value = result[index];
                    if (value === null)
                        continue;
                    const variable = variables[index];
                    const key = (0, utils_1.getNodeKey)(variable);
                    obj[key] = value;
                }
                return obj;
            })
                .catch((error) => {
                displayLog_1.default.error(`[_getVariablesValues] - Failed to read node values from ${url} due to:`, error);
                return {};
            });
        });
    }
    delay(ms) {
        return new Promise((resolve, reject) => {
            setTimeout(() => {
                resolve(true);
            }, ms);
        });
    }
}
exports.discover = new SpinalDiscover();
//# sourceMappingURL=SpinalDiscover.js.map