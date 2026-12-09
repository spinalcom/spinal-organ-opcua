"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports._transformTreeToGraphRecursively = _transformTreeToGraphRecursively;
exports.createExistingDeviceIndex = createExistingDeviceIndex;
exports.getNodeAlreadyCreated = getNodeAlreadyCreated;
const spinal_env_viewer_graph_service_1 = require("spinal-env-viewer-graph-service");
const spinal_model_bmsnetwork_1 = require("spinal-model-bmsnetwork");
const spinal_env_viewer_plugin_documentation_service_1 = require("spinal-env-viewer-plugin-documentation-service");
const node_opcua_1 = require("node-opcua");
const OPCUAService_1 = __importDefault(require("./OPCUAService"));
const utils_1 = require("./utils");
function createGraphOperationLimiter(maxConcurrent) {
    let activeOperations = 0;
    const waitingOperations = [];
    return async (operation) => {
        if (activeOperations >= maxConcurrent) {
            await new Promise((resolve) => waitingOperations.push(resolve));
        }
        else {
            activeOperations++;
        }
        try {
            return await operation();
        }
        finally {
            const nextOperation = waitingOperations.shift();
            if (nextOperation)
                nextOperation();
            else
                activeOperations--;
        }
    };
}
async function _transformTreeToGraphRecursively(context, opcNode, nodesAlreadyCreated, parent, values = {}, depth = 0, limiter) {
    const operationLimiter = limiter || createGraphOperationLimiter(10);
    const { node, relation, alreadyExist } = await operationLimiter(() => getNodeAndRelation(opcNode, nodesAlreadyCreated, values, depth));
    const { children, attributes } = _formatTree(opcNode);
    if (attributes && attributes.length > 0)
        await operationLimiter(() => _createNodeAttributes(node, attributes, values));
    if (parent && !alreadyExist) {
        await operationLimiter(() => parent.addChildInContext(node, relation, spinal_env_viewer_graph_service_1.SPINAL_RELATION_PTR_LST_TYPE, context));
    }
    const promises = (children || []).map(async (el) => {
        const childNodeInfo = await _transformTreeToGraphRecursively(context, el, nodesAlreadyCreated, node, values, depth + 1, operationLimiter);
        return childNodeInfo;
    });
    return Promise.all(promises).then((result) => {
        return { node, relation, alreadyExist };
    });
}
function createDeviceIndexKey(address, port, endpoint, nodeKey) {
    return JSON.stringify([address.trim().toLowerCase(), String(port), (0, utils_1.normalizePath)(`/${endpoint || ""}`), nodeKey]);
}
function createExistingDeviceIndex(devices) {
    const index = new Map();
    for (const device of devices) {
        const address = device.info.server?.address?.get();
        const port = device.info.server?.port?.get();
        const endpoint = device.info.server?.endpoint?.get?.() || "";
        const key = (0, utils_1.getNodeKey)(device.info.get());
        if (address == null || port == null || !key)
            continue;
        index.set(createDeviceIndexKey(address, port, endpoint, key), device);
    }
    return index;
}
async function getNodeAlreadyCreated(context, network, opcNode, deviceIndex) {
    const index = deviceIndex || createExistingDeviceIndex(await network.getChildrenInContext(context));
    const serverInfo = opcNode.server;
    const address = serverInfo?.address;
    const port = serverInfo?.port;
    const endpoint = serverInfo?.endpoint || "";
    if (address == null || port == null)
        return {};
    const pathKey = (0, utils_1.normalizePath)(opcNode.path || "");
    const device = index.get(createDeviceIndexKey(address, port, endpoint, pathKey)) || index.get(createDeviceIndexKey(address, port, endpoint, opcNode?.nodeId?.toString()));
    if (!device)
        return {}; // If no device found, return an empty object
    const info = device.info.get();
    const key = (0, utils_1.getNodeKey)(info);
    const obj = { [key]: device };
    return device
        .findInContext(context, (node) => {
        const info = node.info.get();
        const nodeKey = (0, utils_1.getNodeKey)(info);
        if (nodeKey)
            obj[nodeKey] = node;
        return true;
    })
        .then(() => {
        return obj;
    });
}
async function getNodeAndRelation(opcNode, nodesAlreadyCreated, values = {}, depth = 0) {
    const key = (0, utils_1.getNodeKey)(opcNode);
    let spinalNode = nodesAlreadyCreated[key];
    if (!spinalNode) {
        // If the node does not exist, create it
        if (depth == 0)
            return _generateDevice(opcNode);
        return _generateNodeAndRelation(opcNode, values);
    }
    else {
        _updateNodeInfo(spinalNode, opcNode);
    }
    const relation = _getNodeRelationName(spinalNode.getType().get());
    const data = values[key];
    await _changeValueAndDataType(spinalNode, data);
    return { node: spinalNode, relation, alreadyExist: true };
}
function _updateNodeInfo(spinalNode, opcNode) {
    spinalNode.info.name.set(opcNode.displayName || opcNode.browseName);
    spinalNode.info.idNetwork.set(opcNode?.nodeId?.toString());
    spinalNode.info.path.set((0, utils_1.normalizePath)(opcNode.path || ""));
    if (spinalNode.info.displayName)
        spinalNode.info.displayName.set(opcNode.displayName || opcNode.browseName);
    if (spinalNode.info.browseName)
        spinalNode.info.browseName.set(opcNode.browseName || spinalNode.info.browseName);
    return spinalNode;
}
function _generateNodeAndRelation(node, values = {}) {
    let element;
    let param = {
        id: node?.nodeId?.toString(),
        name: node.displayName,
        path: (0, utils_1.normalizePath)(node.path || ""),
        displayName: node.displayName || node.browseName,
        browseName: node.browseName || node.displayName,
    };
    if (OPCUAService_1.default.isVariable(node)) {
        const key = (0, utils_1.getNodeKey)(node);
        const dataValue = values[key];
        param = {
            ...param,
            typeId: "",
            nodeTypeName: spinal_model_bmsnetwork_1.SpinalBmsEndpoint.nodeTypeName,
            type: spinal_model_bmsnetwork_1.SpinalBmsEndpoint.nodeTypeName,
            // currentValue: dataValue?.value || "null", // may be bad if value is boolean
            currentValue: dataValue?.value,
            dataType: dataValue?.dataType || "",
            unit: "",
        };
        element = new spinal_model_bmsnetwork_1.SpinalBmsEndpoint(param);
    }
    else {
        param = {
            ...param,
            nodeTypeName: spinal_model_bmsnetwork_1.SpinalBmsEndpointGroup.nodeTypeName,
            type: spinal_model_bmsnetwork_1.SpinalBmsEndpointGroup.nodeTypeName,
        };
        element = new spinal_model_bmsnetwork_1.SpinalBmsEndpointGroup(param);
    }
    const spinalNode = new spinal_env_viewer_graph_service_1.SpinalNode(param.name, param.type, element);
    spinalNode.info.add_attr({
        idNetwork: element.id,
        displayName: element.displayName || "",
        browseName: element.browseName || "",
        path: (0, utils_1.normalizePath)(element.path.get() || ""),
    });
    return { node: spinalNode, relation: _getNodeRelationName(param.type), alreadyExist: false };
}
function _generateDevice(node) {
    let param = {
        id: node?.nodeId?.toString(),
        name: node.displayName,
        type: spinal_model_bmsnetwork_1.SpinalBmsDevice.nodeTypeName,
        path: node.path,
        nodeTypeName: spinal_model_bmsnetwork_1.SpinalBmsDevice.nodeTypeName,
        server: {
            address: node.server?.address,
            port: node.server?.port,
            endpoint: node.server?.endpoint || "",
        },
        displayName: node?.displayName,
        browseName: node?.browseName,
    };
    let element = new spinal_model_bmsnetwork_1.SpinalBmsDevice(param);
    const spinalNode = new spinal_env_viewer_graph_service_1.SpinalNode(param.name, param.type, element);
    spinalNode.info.add_attr({
        idNetwork: element.id,
        displayName: element.displayName || "",
        browseName: element.browseName || "",
        path: element.path,
        server: {
            address: node.server?.address,
            port: node.server?.port,
            endpoint: node.server?.endpoint || "",
        },
    });
    return { node: spinalNode, relation: _getNodeRelationName(param.type), alreadyExist: false };
}
function _getNodeRelationName(type) {
    switch (type) {
        case spinal_model_bmsnetwork_1.SpinalBmsEndpoint.nodeTypeName:
            return spinal_model_bmsnetwork_1.SpinalBmsEndpoint.relationName;
        case spinal_model_bmsnetwork_1.SpinalBmsEndpointGroup.nodeTypeName:
            return spinal_model_bmsnetwork_1.SpinalBmsEndpointGroup.relationName;
        case spinal_model_bmsnetwork_1.SpinalBmsDevice.nodeTypeName:
            return spinal_model_bmsnetwork_1.SpinalBmsDevice.relationName;
        case spinal_model_bmsnetwork_1.SpinalBmsNetwork.nodeTypeName:
            return spinal_model_bmsnetwork_1.SpinalBmsNetwork.relationName;
        default:
            throw new Error(`Unknown type ${type}`);
    }
}
function _formatTree(tree) {
    if (tree.nodeClass != node_opcua_1.NodeClass.Variable)
        return { children: tree.children, attributes: [] };
    const result = { children: [], attributes: [] };
    for (const item of tree.children || []) {
        // if (item.nodeClass == NodeClass.Variable && (!item?.children || item?.children?.length == 0)) {
        // 	result.attributes.push(item);
        // } else {
        result.children.push(item);
        // }
    }
    return result;
}
function _createNodeAttributes(node, attributes, values = {}) {
    const categoryName = "OPC Attributes";
    //[TODO] use createOrUpdateAttrsAndCategories
    const formatted = {};
    for (const attr of attributes) {
        const key = (0, utils_1.getNodeKey)(attr);
        const value = values[key]?.value || "";
        if (attr.displayName)
            formatted[attr.displayName] = value;
    }
    return spinal_env_viewer_plugin_documentation_service_1.serviceDocumentation.createOrUpdateAttrsAndCategories(node, categoryName, formatted).then((result) => {
        return result;
    });
}
async function _changeValueAndDataType(node, data) {
    const element = await node.getElement(true);
    if (typeof element.currentValue === "undefined")
        element.add_attr({ currentValue: data?.value });
    else
        element.currentValue.set(data?.value);
    // element.mod_attr("dataType", data?.dataType || "");
    if (typeof element.dataType === "undefined")
        element.add_attr({ dataType: data?.dataType || "" });
    else
        element.dataType.set(data?.dataType || "");
}
//# sourceMappingURL=transformTreeToGraph.js.map