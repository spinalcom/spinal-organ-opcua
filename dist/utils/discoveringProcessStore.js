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
exports.discoveringStore = void 0;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const displayLog_1 = __importDefault(require("./displayLog"));
class DiscoveringStore {
    constructor() {
        this.discoveringFolder = path.resolve(__dirname + '../../../discover.db');
    }
    static getInstance() {
        if (!this._instance) {
            this._instance = new DiscoveringStore();
        }
        return this._instance;
    }
    saveProgress(url, nodesObj, queue, state) {
        const data = JSON.stringify({ url, nodesObj, queue, state });
        // const base64 = Buffer.from(data).toString('base64');
        this.wiriteInFile(url, data);
    }
    getProgress(url) {
        const filePath = this._createFilePath(url);
        if (!fs.existsSync(filePath))
            return null;
        // const base64 = fs.readFileSync(filePath).toString();
        // const data = Buffer.from(base64, 'base64').toString('utf8');
        const data = fs.readFileSync(filePath).toString();
        return JSON.parse(data);
    }
    deleteProgress(url) {
        const filePath = this._createFilePath(url);
        if (!fs.existsSync(filePath))
            return;
        fs.unlinkSync(filePath);
    }
    wiriteInFile(url, data) {
        try {
            this._createDirectoryIfNotExist(this.discoveringFolder);
            const filePath = this._createFilePath(url);
            if (!fs.existsSync(filePath)) {
                fs.writeFileSync(filePath, data);
                return;
            }
            fs.writeFileSync(filePath, data);
        }
        catch (error) {
            displayLog_1.default.warn('Error writing file', error.message);
        }
    }
    fileExist(url) {
        const filePath = this._createFilePath(url);
        return fs.existsSync(filePath);
    }
    _createDirectoryIfNotExist(path) {
        try {
            if (!fs.existsSync(path))
                fs.mkdirSync(this.discoveringFolder);
        }
        catch (error) {
            displayLog_1.default.error('Error creating discovering folder', error);
        }
    }
    _createFilePath(url) {
        return path.resolve(this.discoveringFolder, url.replace(/[^a-zA-Z0-9]/g, '_') + '.db');
    }
}
const discoveringStore = DiscoveringStore.getInstance();
exports.discoveringStore = discoveringStore;
exports.default = discoveringStore;
//# sourceMappingURL=discoveringProcessStore.js.map