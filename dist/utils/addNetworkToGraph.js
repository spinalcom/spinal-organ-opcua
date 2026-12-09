"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.addNetworkToGraph = addNetworkToGraph;
exports.getOrGenNetworkNode = getOrGenNetworkNode;
const spinal_env_viewer_graph_service_1 = require("spinal-env-viewer-graph-service");
const spinal_model_bmsnetwork_1 = require("spinal-model-bmsnetwork");
// import { SpinalOrganOPCUA } from "spinal-model-opcua";
async function addNetworkToGraph(nodes, context, network, organ) {
    const result = [];
    for (const { node, relation } of nodes) {
        const n = await network.addChildInContext(node, relation, spinal_env_viewer_graph_service_1.SPINAL_RELATION_PTR_LST_TYPE, context).catch((e) => { });
        result.push(n);
    }
    return organ.addChildInContext(network, spinal_model_bmsnetwork_1.SpinalBmsNetwork.relationName, spinal_env_viewer_graph_service_1.SPINAL_RELATION_PTR_LST_TYPE, context).catch((e) => {
        return network;
    });
    // const promises = nodes.map(({ node, relation }) => {
    // 	return network.addChildInContext(node, relation, SPINAL_RELATION_PTR_LST_TYPE, context).catch((e) => { });
    // });
    // return Promise.all(promises).then(async (net) => {
    // 	return organ.addChildInContext(network, SpinalBmsNetwork.relationName, SPINAL_RELATION_PTR_LST_TYPE, context).catch((e) => {
    // 		return network;
    // 	});
    // });
}
async function getOrGenNetworkNode(model, context) {
    context = context || (await model.getContext());
    const organ = await model.getOrgan();
    // const organ = await getOrganNode(organElement, context.getId().get());
    const serverName = model.network.name.get();
    // delete server.address;
    const children = await organ.getChildrenInContext(context);
    let network = children.find((child) => child.getName().get() === serverName);
    if (!network) {
        const element = new spinal_model_bmsnetwork_1.SpinalBmsNetwork(serverName, spinal_model_bmsnetwork_1.SpinalBmsNetwork.nodeTypeName);
        const networkNode = new spinal_env_viewer_graph_service_1.SpinalNode(serverName, spinal_model_bmsnetwork_1.SpinalBmsNetwork.nodeTypeName, element);
        network = await organ.addChildInContext(networkNode, spinal_model_bmsnetwork_1.SpinalBmsNetwork.relationName, spinal_env_viewer_graph_service_1.SPINAL_RELATION_PTR_LST_TYPE, context);
    }
    // network.info.mod_attr("serverInfo", server);
    return { network, organ, context };
}
// export function getOrganNode(organ: SpinalOrganOPCUA, contextId: string): Promise<SpinalNode> {
// 	return new Promise((resolve, reject) => {
// 		try {
// 			organ.references[contextId].load((node) => {
// 				if (node instanceof SpinalNode) resolve(node);
// 				else reject("Error: getOrganNode");
// 			});
// 		} catch (error) {
// 			reject(error);
// 		}
// 	});
// }
//# sourceMappingURL=addNetworkToGraph.js.map