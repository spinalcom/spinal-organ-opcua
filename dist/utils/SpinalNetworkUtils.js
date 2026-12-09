"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SpinalNetworkUtils = void 0;
const profile_service_1 = require("./profile_service");
const SpinalDevice_1 = require("../modules/SpinalDevice");
const stream_1 = require("stream");
const Functions_1 = require("./Functions");
const displayLog_1 = __importDefault(require("./displayLog"));
class SpinalNetworkUtils extends stream_1.EventEmitter {
    constructor() {
        super();
    }
    static getInstance() {
        if (!this.instance)
            this.instance = new SpinalNetworkUtils();
        return this.instance;
    }
    async initAllListenersModels(spinalListenerModels) {
        const startTime = Date.now();
        const listenerData = await this._getSpinalListenerData(spinalListenerModels);
        const profiles = {};
        const devicesPromises = [];
        for (const data of listenerData) {
            const { profile } = data;
            if (!profiles[profile.getId().get()]) {
                profiles[profile.getId().get()] = () => profile_service_1.OPCUAProfileService.getInstance().initProfile(profile);
            }
            devicesPromises.push(() => this.initSpinalListenerModel(data));
        }
        return (0, Functions_1.consumeBatch)(devicesPromises, 10).then(async (devicesResults) => {
            const endTime = Date.now();
            displayLog_1.default.log(`All listener models initialized`);
            displayLog_1.default.log(`Starting to initialize profiles...`);
            const profilePromises = Object.values(profiles);
            await (0, Functions_1.consumeBatch)(profilePromises, 10);
            displayLog_1.default.log(`All profiles initialized`);
            return devicesResults.filter((device) => device !== null);
        });
    }
    async getListenerData(spinalListenerModel) {
        const { context, device, profile, network } = await spinalListenerModel.getAllData();
        const listenerIsValid = await this._checkIfListenerModelIsValid(spinalListenerModel, device);
        if (!listenerIsValid) {
            displayLog_1.default.warn(`${device.getName().get()} listener model in info is not valid. Please check the device connection.`);
            return null;
        }
        const serverinfo = device.info.server?.get() || {};
        return { context, device, profile, network, serverinfo, model: spinalListenerModel };
    }
    async initSpinalListenerModel(data) {
        const { context, device, profile, network, model } = data;
        try {
            const serverinfo = device.info.server?.get() || {};
            // const profileData = await OPCUAProfileService.getInstance().initProfile(profile);
            const spinalDevice = new SpinalDevice_1.SpinalDevice(serverinfo, context, network, device, model, profile.getId().get());
            // await spinalDevice.init();
            return spinalDevice;
        }
        catch (error) {
            displayLog_1.default.error(`[initSpinalListenerModel] - Error initializing ${device.getName().get()} due to: ${error.message}`);
            return null;
        }
    }
    _getSpinalListenerData(listeners) {
        listeners = Array.isArray(listeners) ? listeners : [listeners];
        const promises = listeners.map((model) => this.getListenerData(model));
        return Promise.all(promises).then((results) => results.filter((data) => data !== null));
    }
    // public async initProfile(profile: SpinalNode, deviceId: string): Promise<IProfile> {
    // 	const profileId = profile.getId().get();
    // 	const profileInfo = this.profiles.get(profileId);
    // 	if (profileInfo && profileInfo.modificationDate === profile.info.indirectModificationDate.get()) {
    // 		return profileInfo;
    // 	}
    // 	const intervals = await OPCUAProfileService.getIntervals(profile);
    // 	const data = {
    // 		modificationDate: profile.info.indirectModificationDate.get(),
    // 		node: profile,
    // 		intervals,
    // 	};
    // 	this.profiles.set(profileId, data);
    // 	const ids = this.profileToDevices.get(profileId) || new Set();
    // 	ids.add(deviceId);
    // 	this.profileToDevices.set(profileId, ids);
    // 	this._bindProfile(profile);
    // 	return data;
    // }
    // private _bindProfile(profile: SpinalNode) {
    // 	const profileId = profile.getId().get();
    // 	if (this.profileBinded.has(profileId)) return;
    // 	const bindProcess = profile.info.indirectModificationDate.bind(() => {
    // 		const devicesIds: Set<string> | undefined = this.profileToDevices.get(profileId) || new Set();
    // 		spinalLog.log(`profile changed`);
    // 		this.emit("profileUpdated", { profileId: profileId, devicesIds: Array.from(devicesIds) });
    // 	}, false);
    // 	this.profileBinded.set(profileId, bindProcess);
    // }
    // private async collectListenerData(spinalListenerModels: SpinalOPCUAListener[]): Promise<{ profile: SpinalNode[]; listenerData: IListenerData[] }> {
    // 	const promises = spinalListenerModels.map((model) => this.getListenerData(model));
    // 	const allData = await Promise.all(promises);
    // 	const classifiedData: { [profileId: string]: IListenerData[] } = {};
    // 	const result: { first: IListenerData[]; others: IListenerData[] } = { first: [], others: [] };
    // 	for (const data of allData) {
    // 		if (!data) continue;
    // 		const profileId = data.profile.getId().get();
    // 		if (!classifiedData[profileId]) {
    // 			classifiedData[profileId] = [];
    // 			result.first.push(data);
    // 		} else {
    // 			result.others.push(data);
    // 		}
    // 		classifiedData[profileId].push(data);
    // 	}
    // 	return result;
    // }
    async _checkIfListenerModelIsValid(argListenerModel, device) {
        const listenerModel = await device.info.listener.load();
        if (listenerModel._server_id == argListenerModel._server_id)
            return true;
        return false;
        //TODO: check if the listener model is valid, for example, check if the device is still connected;
        // check wich model is the valid one;
    }
}
exports.SpinalNetworkUtils = SpinalNetworkUtils;
//# sourceMappingURL=SpinalNetworkUtils.js.map