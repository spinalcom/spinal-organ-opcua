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
const env_paths_1 = __importDefault(require("env-paths"));
const node_opcua_client_1 = require("node-opcua-client");
const node_opcua_certificate_manager_1 = require("node-opcua-certificate-manager");
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const os = __importStar(require("os"));
const paths = (0, env_paths_1.default)("spinal-organ-opcua");
async function makeCertificate() {
    const configFolder = paths.config;
    const pkiFolder = path.join(configFolder, "pki");
    const certificateManager = new node_opcua_certificate_manager_1.OPCUACertificateManager({
        rootFolder: pkiFolder,
    });
    // spinalLog.log("PKI Folder = ", pkiFolder);
    const clientCertificateManager = new node_opcua_certificate_manager_1.OPCUACertificateManager({
        rootFolder: pkiFolder,
        automaticallyAcceptUnknownCertificate: true,
        name: "pki",
    });
    await clientCertificateManager.initialize();
    const certificateFile = path.join(pkiFolder, "own/certs/spinal-organ-opcua_certificate.pem");
    const privateKeyFile = clientCertificateManager.privateKey;
    if (!fs.existsSync(privateKeyFile)) {
        throw new Error("Cannot find privateKeyFile " + privateKeyFile);
    }
    const applicationName = "spinal-organ-opcua";
    const applicationUri = (0, node_opcua_client_1.makeApplicationUrn)(os.hostname(), applicationName);
    if (!fs.existsSync(certificateFile)) {
        await certificateManager.createSelfSignedCertificate({
            applicationUri,
            outputFile: certificateFile,
            subject: `/CN=${applicationName}/O=Sterfive;/L=France`,
            dns: [],
            // address: [],
            startDate: new Date(),
            validity: 365 * 10,
        });
    }
    return { certificateFile, clientCertificateManager, applicationName, applicationUri };
}
exports.default = makeCertificate();
//# sourceMappingURL=make_certificate.js.map