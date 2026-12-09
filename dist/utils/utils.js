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
Object.defineProperty(exports, "__esModule", { value: true });
exports.coerceFunc = exports.coerceNoop = exports.coerceNumberR = exports.coerceNumber = exports.coerceBoolean = void 0;
exports.getConfig = getConfig;
exports.convertToBrowseDescription = convertToBrowseDescription;
exports.convertSpinalNodeToOPCNode = convertSpinalNodeToOPCNode;
exports.coerceStringToDataType = coerceStringToDataType;
exports.discoverIsCancelled = discoverIsCancelled;
exports.normalizePath = normalizePath;
exports.getDeepestCommonPath = getDeepestCommonPath;
exports.getDiscoveryCacheKey = getDiscoveryCacheKey;
exports.getNodeKey = getNodeKey;
exports.executeConcurrently = executeConcurrently;
exports.isNumericDataType = isNumericDataType;
const node_opcua_1 = require("node-opcua");
const path = __importStar(require("path"));
const dotenv_1 = require("dotenv");
const spinal_model_opcua_1 = require("spinal-model-opcua");
(0, dotenv_1.config)({ path: path.resolve(__dirname, "../../.env"), override: true, quiet: true });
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
function convertToBrowseDescription(node) {
    return {
        nodeId: node.nodeId,
        referenceTypeId: node_opcua_1.ReferenceTypeIds.HierarchicalReferences,
        includeSubtypes: true,
        browseDirection: node_opcua_1.BrowseDirection.Forward,
        resultMask: 0x1c,
    };
}
function convertSpinalNodeToOPCNode(node) {
    const isString = typeof node === "string";
    return {
        displayName: isString ? node : node.info.name.get(),
        nodeId: isString ? node : node.info.idNetwork.get(),
    };
}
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
function discoverIsCancelled(_discoverModel) {
    if (!_discoverModel)
        return true; // if no model is provided, we consider that the discover is cancelled
    return !_discoverModel || _discoverModel.state?.get() == spinal_model_opcua_1.OPCUA_ORGAN_STATES.cancelled;
}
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
function getDiscoveryCacheKey(endpointUrl, entryPointPath) {
    return JSON.stringify([normalizePath(endpointUrl), normalizePath(`/${entryPointPath || "Objects"}`)]);
}
function getNodeKey(opcNode) {
    return normalizePath(opcNode.path || "") || opcNode.nodeId?.toString() || opcNode.idNetwork?.toString() || "";
}
async function executeConcurrently(list, fn, concurrencyLimit = 10) {
    if (list.length === 0)
        return [];
    const results = new Array(list.length);
    const workerCount = Math.min(list.length, Math.max(1, Math.floor(concurrencyLimit)));
    let nextIndex = 0;
    // A worker pool starts the next item as soon as one finishes. Unlike fixed
    // chunks, one slow request no longer holds back all following work.
    const workers = Array.from({ length: workerCount }, async () => {
        while (true) {
            const index = nextIndex++;
            if (index >= list.length)
                return;
            results[index] = await fn(list[index]);
        }
    });
    await Promise.all(workers);
    return results;
}
function isNumericDataType(dataType) {
    const numericDataTypes = [node_opcua_1.DataType.Int16, node_opcua_1.DataType.Int32, node_opcua_1.DataType.Int64, node_opcua_1.DataType.UInt16, node_opcua_1.DataType.UInt32, node_opcua_1.DataType.UInt64, node_opcua_1.DataType.Float, node_opcua_1.DataType.Double];
    const found = numericDataTypes.find((el) => el == dataType);
    return typeof found !== "undefined";
}
//# sourceMappingURL=utils.js.map