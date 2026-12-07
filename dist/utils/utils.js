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
exports.isNumericDataType = exports.executeConcurrently = exports.getNodeKey = exports.getDiscoveryCacheKey = exports.getDeepestCommonPath = exports.normalizePath = exports.discoverIsCancelled = exports.coerceStringToDataType = exports.coerceFunc = exports.coerceNoop = exports.coerceNumberR = exports.coerceNumber = exports.coerceBoolean = exports.convertSpinalNodeToOPCNode = exports.convertToBrowseDescription = exports.getConfig = void 0;
const node_opcua_1 = require("node-opcua");
const path = require("path");
const dotenv_1 = require("dotenv");
const spinal_model_opcua_1 = require("spinal-model-opcua");
(0, dotenv_1.config)({ path: path.resolve(__dirname, "../../.env"), override: true });
function getConfig() {
    return {
        name: process.env.ORGAN_NAME || "EDIT_ME",
        userId: process.env.USER_ID || "EDIT_ME",
        password: process.env.PASSWORD || "EDIT_ME",
        protocol: process.env.PROTOCOL || "EDIT_ME",
        host: process.env.HOST || "EDIT_ME",
        port: process.env.PORT || "EDIT_ME",
        path: process.env.ORGAN_FOLDER_PATH || "EDIT_ME",
        entryPointPath: process.env.OPCUA_SERVER_ENTRYPOINT || "",
    };
}
exports.getConfig = getConfig;
function convertToBrowseDescription(node) {
    return {
        nodeId: node.nodeId,
        referenceTypeId: node_opcua_1.ReferenceTypeIds.HierarchicalReferences,
        includeSubtypes: true,
        browseDirection: node_opcua_1.BrowseDirection.Forward,
        resultMask: 0x1c,
    };
}
exports.convertToBrowseDescription = convertToBrowseDescription;
function convertSpinalNodeToOPCNode(node) {
    const isString = typeof node === "string";
    return {
        displayName: isString ? node : node.info.name.get(),
        nodeId: isString ? node : node.info.idNetwork.get(),
    };
}
exports.convertSpinalNodeToOPCNode = convertSpinalNodeToOPCNode;
const coerceBoolean = (data) => {
    return data === "true" || data === "1" || data === true;
};
exports.coerceBoolean = coerceBoolean;
const coerceNumber = (data) => {
    return parseInt(data, 10);
};
exports.coerceNumber = coerceNumber;
const coerceNumberR = (data) => {
    return parseFloat(data);
};
exports.coerceNumberR = coerceNumberR;
const coerceNoop = (data) => data;
exports.coerceNoop = coerceNoop;
const coerceFunc = (dataType) => {
    switch (dataType) {
        case node_opcua_1.DataType.Boolean:
            return exports.coerceBoolean;
        case node_opcua_1.DataType.Int16:
        case node_opcua_1.DataType.Int32:
        case node_opcua_1.DataType.Int64:
        case node_opcua_1.DataType.UInt16:
        case node_opcua_1.DataType.UInt32:
        case node_opcua_1.DataType.UInt64:
            return exports.coerceNumber;
        case node_opcua_1.DataType.Double:
        case node_opcua_1.DataType.Float:
            return exports.coerceNumberR;
        default:
            return exports.coerceNoop;
    }
};
exports.coerceFunc = coerceFunc;
function coerceStringToDataType(dataType, arrayType, VariantArrayType, data) {
    const c = (0, exports.coerceFunc)(dataType);
    if (arrayType === VariantArrayType.Scalar) {
        return c(data);
    }
    else {
        return data.map((d) => c(d));
    }
}
exports.coerceStringToDataType = coerceStringToDataType;
function discoverIsCancelled(_discoverModel) {
    var _a;
    if (!_discoverModel)
        return true; // if no model is provided, we consider that the discover is cancelled
    return !_discoverModel || ((_a = _discoverModel.state) === null || _a === void 0 ? void 0 : _a.get()) == spinal_model_opcua_1.OPCUA_ORGAN_STATES.cancelled;
}
exports.discoverIsCancelled = discoverIsCancelled;
function normalizePath(nodePath) {
    if (!nodePath)
        return "";
    const protocolMath = nodePath.match(/^([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)/);
    let protocol = "";
    // If a protocol is found, separate it from the path
    if (protocolMath) {
        protocol = protocolMath[1];
        nodePath = nodePath.slice(protocol.length); // Remove the protocol from the path for further processing
    }
    nodePath = nodePath.replace(/\/+/g, "/"); // Replace multiple slashes with a single slash
    if (nodePath.length > 1 && nodePath.endsWith("/"))
        nodePath = nodePath.slice(0, -1); // Remove trailing slash if it exists
    if (protocol && nodePath.startsWith("/"))
        nodePath = nodePath.slice(1); // Remove leading slash if protocol exists
    return protocol + nodePath;
}
exports.normalizePath = normalizePath;
function getDeepestCommonPath(paths, fallback = "/Objects") {
    const normalizedFallback = normalizePath(`/${fallback || "Objects"}`) || "/Objects";
    const pathParts = paths
        .filter((path) => typeof path === "string" && path.trim().length > 0)
        .map((path) => normalizePath(`/${path}`).split("/").filter(Boolean));
    if (pathParts.length === 0)
        return normalizedFallback;
    let commonLength = pathParts[0].length;
    for (let pathIndex = 1; pathIndex < pathParts.length && commonLength > 0; pathIndex++) {
        commonLength = Math.min(commonLength, pathParts[pathIndex].length);
        for (let segmentIndex = 0; segmentIndex < commonLength; segmentIndex++) {
            if (pathParts[pathIndex][segmentIndex] !== pathParts[0][segmentIndex]) {
                commonLength = segmentIndex;
                break;
            }
        }
    }
    return commonLength > 0 ? `/${pathParts[0].slice(0, commonLength).join("/")}` : normalizedFallback;
}
exports.getDeepestCommonPath = getDeepestCommonPath;
function getDiscoveryCacheKey(endpointUrl, entryPointPath) {
    return JSON.stringify([normalizePath(endpointUrl), normalizePath(`/${entryPointPath || "Objects"}`)]);
}
exports.getDiscoveryCacheKey = getDiscoveryCacheKey;
function getNodeKey(opcNode) {
    var _a, _b;
    return normalizePath(opcNode.path || "") || ((_a = opcNode.nodeId) === null || _a === void 0 ? void 0 : _a.toString()) || ((_b = opcNode.idNetwork) === null || _b === void 0 ? void 0 : _b.toString()) || "";
}
exports.getNodeKey = getNodeKey;
function executeConcurrently(list, fn, concurrencyLimit = 10) {
    return __awaiter(this, void 0, void 0, function* () {
        if (list.length === 0)
            return [];
        const results = new Array(list.length);
        const workerCount = Math.min(list.length, Math.max(1, Math.floor(concurrencyLimit)));
        let nextIndex = 0;
        // A worker pool starts the next item as soon as one finishes. Unlike fixed
        // chunks, one slow request no longer holds back all following work.
        const workers = Array.from({ length: workerCount }, () => __awaiter(this, void 0, void 0, function* () {
            while (true) {
                const index = nextIndex++;
                if (index >= list.length)
                    return;
                results[index] = yield fn(list[index]);
            }
        }));
        yield Promise.all(workers);
        return results;
    });
}
exports.executeConcurrently = executeConcurrently;
function isNumericDataType(dataType) {
    const numericDataTypes = [node_opcua_1.DataType.Int16, node_opcua_1.DataType.Int32, node_opcua_1.DataType.Int64, node_opcua_1.DataType.UInt16, node_opcua_1.DataType.UInt32, node_opcua_1.DataType.UInt64, node_opcua_1.DataType.Float, node_opcua_1.DataType.Double];
    const found = numericDataTypes.find((el) => el == dataType);
    return typeof found !== "undefined";
}
exports.isNumericDataType = isNumericDataType;
//# sourceMappingURL=utils.js.map