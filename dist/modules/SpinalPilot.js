"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SpinalPilot = void 0;
const Functions_1 = require("../utils/Functions");
const OPCUAFactory_1 = __importDefault(require("../utils/OPCUAFactory"));
const displayLog_1 = __importDefault(require("../utils/displayLog"));
class SpinalPilot {
    constructor(spinalPilotModel) {
        // private queue: SpinalQueuing = new SpinalQueuing();
        // private isProcessing: boolean = false;
        // private static instance: SpinalPilot;
        this.spinalPilotModel = null;
        this.spinalPilotModel = spinalPilotModel;
    }
    async sendPilotToServer() {
        const requests = this.spinalPilotModel?.requests.get() || [];
        const request = requests[0];
        try {
            if (!request)
                throw new Error("No requests found in the pilot model");
            displayLog_1.default.log(`sending update request to ${request.path} with value ${request.value}`);
            const url = (0, Functions_1.getServerUrl)(request.networkInfo);
            const opcuaService = OPCUAFactory_1.default.getOPCUAInstance(url);
            await opcuaService.checkAndReestablishConnection();
            const newNodeId = await opcuaService.getNodeIdByPath(request.path); // in case the nodeId has changed
            if (newNodeId)
                request.nodeId = newNodeId; // update the nodeId
            await opcuaService.writeNode({ nodeId: request.nodeId }, request.value);
            // Disable disconnect to keep the connection alive for future requests
            // await opcuaService.disconnect(); // disconnect after the write operation
            this.spinalPilotModel?.setSuccessMode();
            displayLog_1.default.log(`[${request.path}] updated successfully`);
        }
        catch (error) {
            displayLog_1.default.log(`the update of [${request.path}] failed due to error: ${error.message}`);
            this.spinalPilotModel?.setErrorMode();
        }
        finally {
            await this.spinalPilotModel?.removeFromGraph();
        }
    }
}
exports.SpinalPilot = SpinalPilot;
exports.default = SpinalPilot;
// const spinalPilot = SpinalPilot.getInstance();
// export default spinalPilot;
// export {
// spinalPilot
// }
//# sourceMappingURL=SpinalPilot.js.map