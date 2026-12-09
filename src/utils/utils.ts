import { IOPCNode } from "../interfaces/OPCNode";
import { IConfig } from "../interfaces/IConfig";
import { BrowseDirection, DataType, ReferenceTypeIds } from "node-opcua";
import { SpinalNode } from "spinal-env-viewer-graph-service";
import * as path from "path";
import { config as dotenvConfig } from "dotenv";
import { OPCUA_ORGAN_STATES, SpinalOPCUADiscoverModel } from "spinal-model-opcua";

dotenvConfig({ path: path.resolve(__dirname, "../../.env"), override: true, quiet: true });

export function getConfig(): IConfig {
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

export function convertToBrowseDescription(node: IOPCNode) {
	return {
		nodeId: node.nodeId,
		referenceTypeId: ReferenceTypeIds.HierarchicalReferences,
		includeSubtypes: true,
		browseDirection: BrowseDirection.Forward,
		resultMask: 0x1c,
	};
}

export function convertSpinalNodeToOPCNode(node: SpinalNode | string): IOPCNode {
	const isString = typeof node === "string";

	return {
		displayName: isString ? node : node.info.name.get(),
		nodeId: isString ? node : node.info.idNetwork.get(),
	};
}

export const coerceBoolean = (data: any) => {
	return data === "true" || data === "1" || data === true;
};

export const coerceNumber = (data: any) => {
	return parseInt(data, 10);
};

export const coerceNumberR = (data: any) => {
	return parseFloat(data);
};

export const coerceNoop = (data: any) => data;

export const coerceFunc = (dataType: DataType) => {
	switch (dataType) {
		case DataType.Boolean:
			return coerceBoolean;
		case DataType.Int16:
		case DataType.Int32:
		case DataType.Int64:
		case DataType.UInt16:
		case DataType.UInt32:
		case DataType.UInt64:
			return coerceNumber;
		case DataType.Double:
		case DataType.Float:
			return coerceNumberR;
		default:
			return coerceNoop;
	}
};

export function coerceStringToDataType(dataType: DataType, arrayType: number, VariantArrayType: any, data: any) {
	const c = coerceFunc(dataType);
	if (arrayType === VariantArrayType.Scalar) {
		return c(data);
	} else {
		return data.map((d: any) => c(d));
	}
}

export function discoverIsCancelled(_discoverModel?: SpinalOPCUADiscoverModel): boolean {
	if (!_discoverModel) return true; // if no model is provided, we consider that the discover is cancelled

	return !_discoverModel || _discoverModel.state?.get() == OPCUA_ORGAN_STATES.cancelled;
}

export function normalizePath(nodePath: string): string {
	if (!nodePath) return "";

	const protocolMath = nodePath.match(/^([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)/);
	let protocol = "";

	// If a protocol is found, separate it from the path
	if (protocolMath) {
		protocol = protocolMath[1];
		nodePath = nodePath.slice(protocol.length); // Remove the protocol from the path for further processing
	}

	nodePath = nodePath.replace(/\/+/g, "/"); // Replace multiple slashes with a single slash

	if (nodePath.length > 1 && nodePath.endsWith("/")) nodePath = nodePath.slice(0, -1); // Remove trailing slash if it exists

	if (protocol && nodePath.startsWith("/")) nodePath = nodePath.slice(1); // Remove leading slash if protocol exists

	return protocol + nodePath;
}

export function getDeepestCommonPath(paths: string[], fallback: string = "/Objects"): string {
	const normalizedFallback = normalizePath(`/${fallback || "Objects"}`) || "/Objects";
	const pathParts = paths
		.filter((path): path is string => typeof path === "string" && path.trim().length > 0)
		.map((path) => normalizePath(`/${path}`).split("/").filter(Boolean));

	if (pathParts.length === 0) return normalizedFallback;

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

export function getDiscoveryCacheKey(endpointUrl: string, entryPointPath: string): string {
	return JSON.stringify([normalizePath(endpointUrl), normalizePath(`/${entryPointPath || "Objects"}`)]);
}

export function getNodeKey(opcNode: IOPCNode): string {
	return normalizePath(opcNode.path || "") || opcNode.nodeId?.toString() || opcNode.idNetwork?.toString() || "";
}

export async function executeConcurrently<T, R>(list: T[], fn: (item: T) => Promise<R>, concurrencyLimit: number = 10): Promise<R[]> {
	if (list.length === 0) return [];

	const results = new Array<R>(list.length);
	const workerCount = Math.min(list.length, Math.max(1, Math.floor(concurrencyLimit)));
	let nextIndex = 0;

	// A worker pool starts the next item as soon as one finishes. Unlike fixed
	// chunks, one slow request no longer holds back all following work.
	const workers = Array.from({ length: workerCount }, async () => {
		while (true) {
			const index = nextIndex++;
			if (index >= list.length) return;
			results[index] = await fn(list[index]);
		}
	});

	await Promise.all(workers);
	return results;
}

export function isNumericDataType(dataType: string | number): boolean {
	const numericDataTypes = [DataType.Int16, DataType.Int32, DataType.Int64, DataType.UInt16, DataType.UInt32, DataType.UInt64, DataType.Float, DataType.Double];
	const found = numericDataTypes.find((el) => el == dataType);
	return typeof found !== "undefined";
}
