import { SPINAL_RELATION_PTR_LST_TYPE, SpinalContext, SpinalGraphService, SpinalNode } from "spinal-env-viewer-graph-service";
import { SpinalBmsDevice, SpinalBmsEndpoint, SpinalBmsEndpointGroup, SpinalBmsNetwork } from "spinal-model-bmsnetwork";
import { serviceDocumentation } from "spinal-env-viewer-plugin-documentation-service";
import { NodeClass } from "node-opcua";

import OPCUAService from "./OPCUAService";
import { IOPCNode } from "../interfaces/OPCNode";
import { getNodeKey, normalizePath } from "./utils";

type GraphOperationLimiter = <T>(operation: () => Promise<T>) => Promise<T>;

function createGraphOperationLimiter(maxConcurrent: number): GraphOperationLimiter {
	let activeOperations = 0;
	const waitingOperations: Array<() => void> = [];

	return async <T>(operation: () => Promise<T>): Promise<T> => {
		if (activeOperations >= maxConcurrent) {
			await new Promise<void>((resolve) => waitingOperations.push(resolve));
		} else {
			activeOperations++;
		}

		try {
			return await operation();
		} finally {
			const nextOperation = waitingOperations.shift();
			if (nextOperation) nextOperation();
			else activeOperations--;
		}
	};
}

export async function _transformTreeToGraphRecursively(context: SpinalContext, opcNode: IOPCNode, nodesAlreadyCreated: { [key: string]: SpinalNode }, parent?: SpinalNode, values: { [key: string]: any } = {}, depth: number = 0, limiter?: GraphOperationLimiter): Promise<{ node: SpinalNode; relation: string; alreadyExist: boolean }> {
	const operationLimiter = limiter || createGraphOperationLimiter(10);
	const { node, relation, alreadyExist } = await operationLimiter(() => getNodeAndRelation(opcNode, nodesAlreadyCreated, values, depth));

	const { children, attributes } = _formatTree(opcNode);
	if (attributes && attributes.length > 0) await operationLimiter(() => _createNodeAttributes(node, attributes, values));

	if (parent && !alreadyExist) {
		await operationLimiter(() => parent.addChildInContext(node, relation, SPINAL_RELATION_PTR_LST_TYPE, context));
	}

	const promises = (children || []).map(async (el) => {
		const childNodeInfo = await _transformTreeToGraphRecursively(context, el, nodesAlreadyCreated, node, values, depth + 1, operationLimiter);
		return childNodeInfo;
	});

	return Promise.all(promises).then((result) => {
		return { node, relation, alreadyExist };
	});
}

function createDeviceIndexKey(address: string, port: string | number, endpoint: string, nodeKey: string): string {
	return JSON.stringify([address.trim().toLowerCase(), String(port), normalizePath(`/${endpoint || ""}`), nodeKey]);
}

export function createExistingDeviceIndex(devices: SpinalNode[]): Map<string, SpinalNode> {
	const index = new Map<string, SpinalNode>();

	for (const device of devices) {
		const address = device.info.server?.address?.get();
		const port = device.info.server?.port?.get();
		const endpoint = device.info.server?.endpoint?.get?.() || "";
		const key = getNodeKey(device.info.get());
		if (address == null || port == null || !key) continue;

		index.set(createDeviceIndexKey(address, port, endpoint, key), device);
	}

	return index;
}

export async function getNodeAlreadyCreated(context: SpinalContext, network: SpinalNode, opcNode: IOPCNode, deviceIndex?: Map<string, SpinalNode>): Promise<{ [key: string]: SpinalNode }> {
	const index = deviceIndex || createExistingDeviceIndex(await network.getChildrenInContext(context));

	const serverInfo: IOPCNode["server"] = opcNode.server;
	const address = serverInfo?.address;
	const port = serverInfo?.port;
	const endpoint = serverInfo?.endpoint || "";
	if (address == null || port == null) return {};

	const pathKey = normalizePath(opcNode.path || "");
	const device = index.get(createDeviceIndexKey(address, port, endpoint, pathKey)) || index.get(createDeviceIndexKey(address, port, endpoint, opcNode?.nodeId?.toString()));

	if (!device) return {}; // If no device found, return an empty object
	const info = device.info.get();

	const key = getNodeKey(info);
	const obj = { [key]: device };

	return device
		.findInContext(context, (node) => {
			const info = node.info.get();
			const nodeKey = getNodeKey(info);

			if (nodeKey) obj[nodeKey] = node;

			return true;
		})
		.then(() => {
			return obj;
		});
}

async function getNodeAndRelation(opcNode: IOPCNode, nodesAlreadyCreated: { [key: string]: SpinalNode }, values: { [key: string]: any } = {}, depth: number = 0): Promise<{ node: SpinalNode; relation: string; alreadyExist: boolean }> {
	const key = getNodeKey(opcNode);
	let spinalNode: SpinalNode = nodesAlreadyCreated[key];

	if (!spinalNode) {
		// If the node does not exist, create it
		if (depth == 0) return _generateDevice(opcNode);
		return _generateNodeAndRelation(opcNode, values);
	} else {
		_updateNodeInfo(spinalNode, opcNode);
	}

	const relation = _getNodeRelationName(spinalNode.getType().get());
	const data = values[key];
	await _changeValueAndDataType(spinalNode, data);
	return { node: spinalNode, relation, alreadyExist: true };
}

function _updateNodeInfo(spinalNode: SpinalNode, opcNode: IOPCNode): SpinalNode {
	spinalNode.info.name.set(opcNode.displayName || opcNode.browseName);
	spinalNode.info.idNetwork.set(opcNode?.nodeId?.toString());
	spinalNode.info.path.set(normalizePath(opcNode.path || ""));

	if (spinalNode.info.displayName) spinalNode.info.displayName.set(opcNode.displayName || opcNode.browseName);
	if (spinalNode.info.browseName) spinalNode.info.browseName.set(opcNode.browseName || spinalNode.info.browseName);

	return spinalNode;
}

function _generateNodeAndRelation(node: IOPCNode, values: { [key: string]: any } = {}): { node: SpinalNode; relation: string; alreadyExist: boolean } {
	let element;
	let param: any = {
		id: node?.nodeId?.toString(),
		name: node.displayName,
		path: normalizePath(node.path || ""),
		displayName: node.displayName || node.browseName,
		browseName: node.browseName || node.displayName,
	};

	if (OPCUAService.isVariable(node)) {
		const key = getNodeKey(node);
		const dataValue = values[key];
		param = {
			...param,
			typeId: "",
			nodeTypeName: SpinalBmsEndpoint.nodeTypeName,
			type: SpinalBmsEndpoint.nodeTypeName,
			// currentValue: dataValue?.value || "null", // may be bad if value is boolean
			currentValue: dataValue?.value,
			dataType: dataValue?.dataType || "",
			unit: "",
		};

		element = new SpinalBmsEndpoint(param);
	} else {
		param = {
			...param,
			nodeTypeName: SpinalBmsEndpointGroup.nodeTypeName,
			type: SpinalBmsEndpointGroup.nodeTypeName,
		};

		element = new SpinalBmsEndpointGroup(param);
	}

	const spinalNode = new SpinalNode(param.name, param.type, element);
	spinalNode.info.add_attr({
		idNetwork: element.id,
		displayName: element.displayName || "",
		browseName: element.browseName || "",
		path: normalizePath(element.path.get() || ""),
	});

	return { node: spinalNode, relation: _getNodeRelationName(param.type), alreadyExist: false };
}

function _generateDevice(node: IOPCNode) {
	let param = {
		id: node?.nodeId?.toString(),
		name: node.displayName,
		type: SpinalBmsDevice.nodeTypeName,
		path: node.path,
		nodeTypeName: SpinalBmsDevice.nodeTypeName,
		server: {
			address: node.server?.address,
			port: node.server?.port,
			endpoint: node.server?.endpoint || "",
		},
		displayName: node?.displayName,
		browseName: node?.browseName,
	};

	let element = new SpinalBmsDevice(param as any);
	const spinalNode = new SpinalNode(param.name, param.type, element);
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

function _getNodeRelationName(type: string) {
	switch (type) {
		case SpinalBmsEndpoint.nodeTypeName:
			return SpinalBmsEndpoint.relationName;

		case SpinalBmsEndpointGroup.nodeTypeName:
			return SpinalBmsEndpointGroup.relationName;

		case SpinalBmsDevice.nodeTypeName:
			return SpinalBmsDevice.relationName;

		case SpinalBmsNetwork.nodeTypeName:
			return SpinalBmsNetwork.relationName;
		default:
			throw new Error(`Unknown type ${type}`);
	}
}

function _formatTree(tree: IOPCNode) {
	if (tree.nodeClass != NodeClass.Variable) return { children: tree.children, attributes: [] };
	const result: { children: IOPCNode[]; attributes: IOPCNode[] } = { children: [], attributes: [] };

	for (const item of tree.children || []) {
		// if (item.nodeClass == NodeClass.Variable && (!item?.children || item?.children?.length == 0)) {
		// 	result.attributes.push(item);
		// } else {
		result.children.push(item);
		// }
	}

	return result;
}

function _createNodeAttributes(node: SpinalNode, attributes: IOPCNode[], values: { [key: string]: any } = {}) {
	const categoryName: string = "OPC Attributes";

	//[TODO] use createOrUpdateAttrsAndCategories
	const formatted: { [name: string]: any } = {};

	for (const attr of attributes) {
		const key = getNodeKey(attr);
		const value = values[key]?.value || "";

		if (attr.displayName) formatted[attr.displayName] = value;
	}

	return serviceDocumentation.createOrUpdateAttrsAndCategories(node, categoryName, formatted).then((result) => {
		return result;
	});
}

async function _changeValueAndDataType(node: SpinalNode, data: { value: any; dataType: string }) {
	const element = await node.getElement(true);

	if (typeof element.currentValue === "undefined") element.add_attr({ currentValue: data?.value });
	else element.currentValue.set(data?.value);

	// element.mod_attr("dataType", data?.dataType || "");
	if (typeof element.dataType === "undefined") element.add_attr({ dataType: data?.dataType || "" });
	else element.dataType.set(data?.dataType || "");
}
