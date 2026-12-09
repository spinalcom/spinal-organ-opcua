"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.OPCUAFactory = void 0;
const OPCUAService_1 = __importDefault(require("./OPCUAService"));
class OPCUAFactory {
    static { this.services = {}; }
    static getOPCUAInstance(url, model) {
        if (this.services[url]) {
            if (model)
                this.services[url].setDiscoverModel(model);
            return this.services[url];
        }
        const opcuaService = new OPCUAService_1.default(url, model);
        this.services[url] = opcuaService;
        return opcuaService;
    }
    static resetOPCUAInstance(url) {
        if (this.services[url]) {
            delete this.services[url];
        }
    }
}
exports.OPCUAFactory = OPCUAFactory;
exports.default = OPCUAFactory;
//# sourceMappingURL=OPCUAFactory.js.map