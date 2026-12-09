"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.OPCUAProfileService = exports.PROFILE_UPDATE_EVENT = exports.INTERVAL_TO_ITEM = exports.ITEM_LIST_TO_ITEM = exports.SUPERVISION_TO_INTERVAL = exports.PROFILE_TO_SUPERVISION = exports.PROFILE_TO_ITEMS_GROUP = exports.CONTEXT_TO_PROFILE_RELATION = exports.INTERVAL_TYPE = exports.SUPERVISION_TYPE = exports.ITEM_TYPE = exports.ITEM_LIST_TYPE = exports.PROFILE_TYPE = exports.CONTEXT_TYPE = exports.SUPERVISION_NAME = exports.ITEMS_GROUP_NAME = exports.CONTEXT_NAME = void 0;
const events_1 = require("events");
const displayLog_1 = __importDefault(require("./displayLog"));
// NAMES
exports.CONTEXT_NAME = "OPCdeviceProfileContext";
exports.ITEMS_GROUP_NAME = "Item_list";
exports.SUPERVISION_NAME = "Supervision";
// TYPES
exports.CONTEXT_TYPE = "OPCUA Profile";
exports.PROFILE_TYPE = "OPCUADeviceProfile";
exports.ITEM_LIST_TYPE = "itemList";
exports.ITEM_TYPE = "item";
exports.SUPERVISION_TYPE = "Supervision";
exports.INTERVAL_TYPE = "Interval";
// RELATIONS
exports.CONTEXT_TO_PROFILE_RELATION = "hasProfile";
exports.PROFILE_TO_ITEMS_GROUP = "hasItems";
exports.PROFILE_TO_SUPERVISION = "hasSupervision";
exports.SUPERVISION_TO_INTERVAL = "hasIntervalTime";
exports.ITEM_LIST_TO_ITEM = "hasItem";
exports.INTERVAL_TO_ITEM = "hasItem";
exports.PROFILE_UPDATE_EVENT = "profileUpdated";
class OPCUAProfileService extends events_1.EventEmitter {
    constructor() {
        super();
        this._profiles = new Map();
        this._profileToDevices = new Map();
        this._profileBinded = new Map();
        this.setMaxListeners(0);
    }
    static getInstance() {
        if (!OPCUAProfileService._instance) {
            OPCUAProfileService._instance = new OPCUAProfileService();
        }
        return OPCUAProfileService._instance;
    }
    getProfile(profileId) {
        return this._profiles.get(profileId);
    }
    async initProfile(profile) {
        const profileId = profile.getId().get();
        const profileInfo = this._profiles.get(profileId);
        if (profileInfo && profileInfo.modificationDate === profile.info.indirectModificationDate.get()) {
            return profileInfo;
        }
        const data = await this._updateProfileData(profile);
        // this._addDeviceToProfile(profileId, deviceIds);
        this._bindProfile(profile);
        return data;
    }
    async _updateProfileData(profile) {
        const intervals = await this.getIntervals(profile);
        const data = { modificationDate: profile.info.indirectModificationDate.get(), node: profile, intervals };
        this._profiles.set(profile.getId().get(), data);
        return data;
    }
    _addDeviceToProfile(profileId, deviceIds) {
        if (!Array.isArray(deviceIds))
            deviceIds = [deviceIds];
        const ids = this._profileToDevices.get(profileId) || new Set();
        deviceIds.forEach((id) => ids.add(id));
        this._profileToDevices.set(profileId, ids);
    }
    async getItems(profile) {
        const itemListNode = await this.getItemListNode(profile);
        if (itemListNode)
            return itemListNode.getChildren(exports.ITEM_LIST_TO_ITEM);
        return [];
    }
    async getItemListNode(profile) {
        const children = await profile.getChildren([]);
        return children.find((el) => el.getName().get() === exports.ITEMS_GROUP_NAME);
    }
    _bindProfile(profile) {
        const profileId = profile.getId().get();
        if (this._profileBinded.has(profileId))
            return;
        const bindProcess = profile.info.indirectModificationDate.bind(async () => {
            displayLog_1.default.log(`[${profileId}] - profile changed, updating profile Data`);
            await this._updateProfileData(profile);
            displayLog_1.default.log(`[${profileId}] - profile updated, emitting event`);
            this.emit(exports.PROFILE_UPDATE_EVENT, { profileId: profileId });
            // const devicesIds: Set<string> | undefined = this._profileToDevices.get(profileId) || new Set();
            // spinalLog.log(`profile changed`);
            // this.emit(PROFILE_UPDATE_EVENT, { profileId: profileId, devicesIds: Array.from(devicesIds) });
        }, false);
        this._profileBinded.set(profileId, bindProcess);
    }
    async getIntervals(profile) {
        const supervisionNode = await this.getSupervisionNode(profile);
        if (supervisionNode) {
            const intervals = await supervisionNode.getChildren(exports.SUPERVISION_TO_INTERVAL);
            const promises = intervals.map(async (node) => {
                const children = await node.getChildren(exports.INTERVAL_TO_ITEM);
                return {
                    ...node.info.get(),
                    children: children.map((el) => el.info.get()),
                };
            });
            return Promise.all(promises);
        }
        return [];
    }
    async getSupervisionNode(profile) {
        const children = await profile.getChildren();
        return children.find((el) => el.getName().get() === exports.SUPERVISION_NAME);
    }
}
exports.OPCUAProfileService = OPCUAProfileService;
//# sourceMappingURL=profile_service.js.map