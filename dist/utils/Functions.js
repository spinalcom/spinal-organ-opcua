"use strict";
/*
 * Copyright 2022 SpinalCom - www.spinalcom.com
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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SpinalPilotCallback = exports.SpinalDiscoverCallback = exports.SpinalListnerCallback = exports.GetPm2Instance = exports.WaitModelReady = void 0;
exports.bindOrganModels = bindOrganModels;
exports.getVariablesList = getVariablesList;
exports.getServerUrl = getServerUrl;
exports.restartProcessById = restartProcessById;
exports.consumeBatch = consumeBatch;
exports.clearOrganModel = clearOrganModel;
const displayLog_1 = __importDefault(require("./displayLog"));
const spinal_core_connectorjs_type_1 = require("spinal-core-connectorjs_type");
const node_opcua_1 = require("node-opcua");
const spinal_env_viewer_graph_service_1 = require("spinal-env-viewer-graph-service");
const spinal_connector_service_1 = require("spinal-connector-service");
const SpinalDiscover_1 = require("../modules/SpinalDiscover");
const SpinalMonitoring_1 = require("../modules/SpinalMonitoring");
const SpinalPilot_1 = require("../modules/SpinalPilot");
const pm2 = require("pm2"); // not "import * as": esModuleInterop would copy only own properties, and list/restart are on the prototype
const utils_1 = require("./utils");
const clearOrgan_1 = require("./clearOrgan");
const lodash = __importStar(require("lodash"));
const WaitModelReady = () => {
    return new Promise((resolve) => {
        const waitLoop = () => {
            if (spinal_core_connectorjs_type_1.FileSystem._sig_server === false) {
                setTimeout(waitLoop, 200);
                return;
            }
            resolve(true);
        };
        waitLoop();
    });
};
exports.WaitModelReady = WaitModelReady;
const GetPm2Instance = (organName) => {
    return new Promise((resolve, reject) => {
        pm2.list((err, apps) => {
            if (err) {
                displayLog_1.default.error(err);
                return reject(err);
            }
            const instance = apps.find((app) => app.name === organName);
            resolve(instance);
        });
    });
};
exports.GetPm2Instance = GetPm2Instance;
// function findFileInDirectory(directory: spinal.Directory, fileName: string): Promise<SpinalOrganOPCUA | void> {
// 	return new Promise((resolve, reject) => {
// 		for (let index = 0; index < directory.length; index++) {
// 			const element = directory[index];
// 			const elementName = element.name.get();
// 			if (elementName.toLowerCase() === `${fileName}.conf`.toLowerCase()) {
// 				return element.load((file: SpinalOrganOPCUA) => {
// 					WaitModelReady().then(() => {
// 						resolve(file);
// 					});
// 				});
// 			}
// 		}
// 		resolve(undefined);
// 	});
// }
////////////////////////////////////////////////
////                 CALLBACKS                //
////////////////////////////////////////////////
async function bindOrganModels(organModel) {
    // if (!organIsCompatible(organModel)) {
    // 	if (!clearnOrgan()) throw new Error("[bindModels] - Organ model incompatible. Update it or set CLEAR_ORGAN_IF_NOT_COMPATIBLE=1.");
    // 	spinalLog.log("[bindModels] - Clearing organ model...");
    // 	await clearOrganModel(organModel);
    // 	spinalLog.log("[bindModels] - Organ model cleared. Rebinding models...");
    // }
    const { discover, listener, pilot } = await organModel.getModels();
    if (!discover || !listener || !pilot) {
        throw new Error("[bindModels] - Organ model is missing one or more required models (discover, listener, pilot).");
    }
    const listenerAlreadyBinded = new Set();
    const discoverAlreadyBinded = new Set();
    ////////////////
    //bind discover model[discover]
    ////////////////
    bindDiscoverModel(discover, organModel, discoverAlreadyBinded);
    ///////////////
    //  bind pilot model [write value to bacnet device]
    ///////////////
    bindPilotModel(pilot, organModel);
    ////////////
    //  bind listener model [monitoring bacnet device]
    ////////////
    bindListenerModel(listener, organModel, listenerAlreadyBinded);
}
function bindListenerModel(listenerModel, organModel, listenerAlreadyBinded) {
    if (!listenerModel?.modification_date)
        return;
    listenerModel.modification_date.bind(async () => {
        const listenerList = await organModel.getListenerModelFromGraph();
        if (!listenerList)
            return;
        for (let i = 0; i < listenerList.length; i++) {
            const spinalListenerModel = listenerList[i];
            if (listenerAlreadyBinded.has(spinalListenerModel._server_id))
                continue;
            await (0, exports.SpinalListnerCallback)(spinalListenerModel, organModel);
            listenerAlreadyBinded.add(spinalListenerModel._server_id);
        }
    }, true);
}
function bindDiscoverModel(discoverModel, organModel, discoverAlreadyBinded) {
    discoverModel.modification_date.bind(async () => {
        const discoverList = await organModel.getDiscoverModelFromGraph();
        if (!discoverList)
            return;
        for (const spinalDiscoverModel of discoverList) {
            const serverId = spinalDiscoverModel?._server_id;
            if (typeof serverId !== "number")
                continue;
            if (discoverAlreadyBinded.has(serverId))
                continue;
            (0, exports.SpinalDiscoverCallback)(spinalDiscoverModel, organModel);
            discoverAlreadyBinded.add(serverId);
        }
    });
}
function bindPilotModel(pilotModel, organModel) {
    if (!pilotModel?.modification_date)
        return;
    pilotModel.modification_date.bind(async () => {
        const pilotList = await organModel.getPilotModelFromGraph();
        if (!pilotList)
            return;
        for (const spinalPilotModel of pilotList) {
            (0, exports.SpinalPilotCallback)(spinalPilotModel, organModel);
        }
    }, true);
}
async function checkOrgan(spinalOrgan, organId) {
    try {
        if (!organId)
            return false;
        await (0, exports.WaitModelReady)();
        let spinalDisoverModelOrgan = await spinalOrgan.getOrgan();
        if (spinalDisoverModelOrgan instanceof spinal_env_viewer_graph_service_1.SpinalNode) {
            spinalDisoverModelOrgan = await spinalDisoverModelOrgan.getElement(true);
        }
        return !!(organId === spinalDisoverModelOrgan.id?.get());
    }
    catch (error) {
        return false;
    }
}
const SpinalListnerCallback = async (spinalListenerModel, organModel) => {
    const itsForme = await checkOrgan(spinalListenerModel, organModel.id?.get());
    if (itsForme)
        SpinalMonitoring_1.spinalMonitoring.addToDeviceToMonitorQueue(spinalListenerModel);
};
exports.SpinalListnerCallback = SpinalListnerCallback;
const SpinalDiscoverCallback = async (spinalDisoverModel, organModel) => {
    try {
        const itsForme = await checkOrgan(spinalDisoverModel, organModel.id?.get());
        if (!itsForme)
            return false;
        // Check if model is not timeout.
        const minute = 2 * (60 * 1000);
        const time = Date.now();
        const creation = spinalDisoverModel.creation?.get() || 0;
        const state = spinalDisoverModel.state.get();
        const timeout = time - creation >= minute;
        // Check if model is not timeout.
        if (timeout || [spinal_connector_service_1.STATES.created, spinal_connector_service_1.STATES.cancelled].includes(state))
            throw "Time out !";
        SpinalDiscover_1.discover.addToQueue(spinalDisoverModel);
    }
    catch (error) {
        spinalDisoverModel.changeState(spinal_connector_service_1.STATES.timeout);
        return spinalDisoverModel.removeFromGraph();
    }
};
exports.SpinalDiscoverCallback = SpinalDiscoverCallback;
const SpinalPilotCallback = async (spinalPilotModel, organModel) => {
    try {
        const itsForme = await checkOrgan(spinalPilotModel, organModel.id?.get());
        if (!itsForme)
            return;
        const spinalPilot = new SpinalPilot_1.SpinalPilot(spinalPilotModel);
        await spinalPilot.sendPilotToServer();
    }
    catch (error) {
        spinalPilotModel?.setErrorMode();
        await spinalPilotModel?.removeFromNode();
    }
};
exports.SpinalPilotCallback = SpinalPilotCallback;
function getVariablesList(tree) {
    const variables = [];
    addToObj(tree);
    return variables;
    // Recursively add nodes to the variables list
    function addToObj(n) {
        if (n.nodeClass === node_opcua_1.NodeClass.Variable) {
            variables.push(n);
        }
        for (const i of n.children || []) {
            addToObj(i);
        }
    }
}
function getServerUrl(serverInfo) {
    const prefix = "opc.tcp://";
    const ip = (serverInfo.address || serverInfo.ip)?.trim();
    const port = serverInfo.port?.toString()?.trim();
    let endpoint = (serverInfo.endpoint || "")?.trim();
    return (0, utils_1.normalizePath)(`${prefix}/${ip}:${port}/${endpoint}`);
}
function restartProcessById(instanceId) {
    return new Promise((resolve, reject) => {
        pm2.restart(instanceId, (err) => {
            if (err)
                return resolve(false);
            resolve(true);
        });
    });
}
async function consumeBatch(functions, batchSize) {
    if (!functions.length)
        return [];
    const safeBatchSize = Math.max(1, batchSize);
    const chunks = lodash.chunk(functions, safeBatchSize);
    const result = [];
    for (const chunk of chunks) {
        const chunkResults = await Promise.allSettled(chunk.map((fn) => fn()));
        result.push(...chunkResults);
    }
    return result.reduce((acc, item) => {
        if (item.status === "fulfilled")
            acc.push(item.value);
        return acc;
    }, []);
}
function organIsCompatible(organModel) {
    if (organModel.discover instanceof spinal_connector_service_1.ModelsInfo && organModel.listener instanceof spinal_connector_service_1.ModelsInfo && organModel.pilot instanceof spinal_connector_service_1.ModelsInfo)
        return true;
    return false;
}
async function clearOrganModel(organModel) {
    return (0, clearOrgan_1.clearOrgan)(organModel).catch((err) => {
        displayLog_1.default.error("[clearOrganModel] - Error clearing organ model:", err);
        process.exit(1);
    });
}
//# sourceMappingURL=Functions.js.map