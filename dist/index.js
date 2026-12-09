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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
// import { config as dotenvConfig } from "dotenv";
const spinal_core_connectorjs_type_1 = require("spinal-core-connectorjs_type");
const utils_1 = require("./utils/utils");
const Functions_1 = require("./utils/Functions");
const spinal_model_opcua_1 = require("spinal-model-opcua");
const spinal_connector_service_1 = require("spinal-connector-service");
const nodePath = __importStar(require("path"));
const displayLog_1 = __importDefault(require("./utils/displayLog"));
// dotenvConfig({ path: nodepath.resolve(__dirname, "../.env"), override: true });
const { protocol, host, port, userId, password, path, name } = (0, utils_1.getConfig)();
const url = `${protocol}://${userId}:${password}@${host}:${port}/`;
const connect = spinal_core_connectorjs_type_1.spinalCore.connect(url);
const organInfo = {
    name,
    type: spinal_model_opcua_1.OPCUA_ORGAN_TYPE,
    path: nodePath.normalize(nodePath.join(path, `${name}`)),
    model: new spinal_model_opcua_1.SpinalOrganOPCUA(name, spinal_model_opcua_1.OPCUA_ORGAN_TYPE),
};
const spinalConnectorService = spinal_connector_service_1.SpinalConnectorService.getInstance();
spinalConnectorService
    .initialize(connect, organInfo)
    .then(async ({ alreadyExists, node: organModel }) => {
    // initialize the list of models to bind with the organ,
    // this is necessary to be able to bind the models with the organ when it is created or when it is found in the graph
    await organModel.initializeModelsList();
    if (alreadyExists) {
        const { valid, message } = await organModel.checkOrganDataValidity();
        if (valid)
            console.log("Organ data is valid and compatible, no need to clear");
        if (!valid) {
            const clear = process.env.CLEAR_ORGAN_IF_NOT_COMPATIBLE == "1" || process.env.CLEAR_ORGAN_IF_NOT_COMPATIBLE == "true";
            // if the organ is not compatible and the clear flag is not set, throw an error
            if (!clear) {
                throw new Error("Organ data is not compatible and clear flag is not set");
            }
            displayLog_1.default.log("Organ data is not compatible, clearing organ...");
            await (0, Functions_1.clearOrganModel)(organModel);
        }
    }
    // Bind the restart function to PM2 events
    const pm2_instance = await (0, Functions_1.GetPm2Instance)(name);
    const pm2_id = pm2_instance ? pm2_instance.pm_id : null;
    if (pm2_id) {
        organModel.restart?.set(false);
        organModel.restart?.bind(() => {
            if (organModel.restart?.get())
                (0, Functions_1.restartProcessById)(pm2_id);
        });
    }
    // end of restart function to bind
    const message = alreadyExists ? "organ found !" : "organ not found, creating new organ !";
    displayLog_1.default.log(message);
    await (0, Functions_1.bindOrganModels)(organModel);
})
    .catch((err) => {
    displayLog_1.default.error(err);
});
//# sourceMappingURL=index.js.map