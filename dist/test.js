"use strict";
// import { SpinalBmsDevice } from "spinal-model-bmsnetwork";
// import { getConfig } from "./utils/utils";
// import discoveringStore from "./utils/discoveringProcessStore";
// import OPCUAService from "./utils/OPCUAService";
// import OPCUAFactory from "./utils/OPCUAFactory";
// import { SpinalContext, SpinalGraph, SpinalNode } from "spinal-env-viewer-graph-service";
// import spinalLog from "./utils/displayLog";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
// const { spinalCore } = require("spinal-core-connectorjs_type");
// const { SpinalBmsNetwork } = require("spinal-model-bmsnetwork");
// const { SpinalNode, SPINAL_RELATION_PTR_LST_TYPE, SpinalContext, SpinalGraph } = require("spinal-model-graph");
// const { SpinalOPCUADiscoverModel } = require("spinal-model-opcua");
// export function getNetwork(connect: spinal.FileSystem): Promise<{ organ: any; context: any; network: any; graph: any }> {
// 	return new Promise((resolve, reject) => {
// 		const path = "/__users__/admin/Digital twin";
// 		spinalCore.load(connect, path, async (graph: SpinalGraph) => {
// 			const contextName = "test opcua";
// 			const organName = "spinal-organ-opcua-dev";
// 			const context = await getContext(graph, contextName);
// 			const organ = await getOrgan(context, organName);
// 			const network = {
// 				address: "spinalcom",
// 				port: "5011",
// 				name: "Server Local",
// 				endpoint: "/IcoFwxServer",
// 			}
// 			return resolve({ graph, context, organ, network });
// 		},
// 			() => {
// 				spinalLog.log("hello");
// 			}
// 		);
// 	});
// }
// async function getContext(graph: SpinalGraph, contextName: string): Promise<SpinalContext> {
// 	const children: SpinalNode[] = await graph.getChildren();
// 	return children.find((el) => el.getName().get() === contextName);
// }
// async function getOrgan(context: SpinalContext, organName: string): Promise<SpinalNode> {
// 	const children: SpinalNode[] = await context.getChildren();
// 	return children.find((el) => el.getName().get() === organName);
// }
// (async function () {
// 	const { protocol, host, port, userId, password, path, name } = getConfig();
// 	const url = `${protocol}://${userId}:${password}@${host}:${port}/`;
// 	const connect: spinal.FileSystem = spinalCore.connect(url);
// 	const { graph, context, organ, network } = await getNetwork(connect);
// 	// const spinalOPCUADiscoverModel = new SpinalOPCUADiscoverModel(graph, context, organ, network);
// 	// const excelPath = `opc.tcp://172.29.32.47:26543`;
// 	// const excelData = await discoveringStore.getProgress(excelPath);
// 	// spinalOPCUADiscoverModel.addToGraph();
// 	// await spinalOPCUADiscoverModel.setTreeDiscovered(excelData);
// 	// const tree = await spinalOPCUADiscoverModel.getTreeDiscovered();
// 	// spinalLog.log(tree);
// 	//////////////		 	COV		 //////////////
// 	const ex_path = `opc.tcp://spinalcom:5011/IcoFwxServer`;
// 	const nodeId = "ns=1;s=ac:Metiers/CVC/Test pilotage";
// 	const opcuaService = OPCUAFactory.getOPCUAInstance(ex_path);
// 	await opcuaService.checkAndReestablishConnection();
// 	opcuaService.monitorItem([nodeId], (id, dataValue) => {
// 		spinalLog.log(`Node id: ${id} value: ${dataValue}`);
// 	});
// }())
const displayLog_1 = __importDefault(require("./utils/displayLog"));
const OPCUAFactory_1 = require("./utils/OPCUAFactory");
function getNodePaht(ip, port, nodePath) {
    const opcuaService = OPCUAFactory_1.OPCUAFactory.getOPCUAInstance(`opc.tcp://${ip}:${port}`);
    opcuaService
        .checkAndReestablishConnection()
        .then(() => {
        // opcuaService
        // 	.getNodeIdByPath(nodePath)
        opcuaService
            .searchNodeUsingTreeBrowse(nodePath)
            .then((nodeId) => {
            displayLog_1.default.log(`Node id for path ${nodePath}: ${nodeId}`);
        })
            .catch((err) => {
            displayLog_1.default.error(`Error getting node id for path ${nodePath}:`, err);
        });
    })
        .catch((err) => {
        displayLog_1.default.error(err);
    });
}
//# sourceMappingURL=test.js.map