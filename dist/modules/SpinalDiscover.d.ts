/// <reference types="node" />
import { EventEmitter } from "events";
import { SpinalOPCUADiscoverModel } from "spinal-model-opcua";
declare class SpinalDiscover extends EventEmitter {
    private _discoverQueue;
    private _isProcess;
    constructor();
    private listenEvent;
    addToQueue(model: SpinalOPCUADiscoverModel): void;
    private _discoverNext;
    private _bindDiscoverModel;
    private _discoverDevices;
    private _retryFailedServerDiscovery;
    private _fetchServerDiscovery;
    private _discoverDevice;
    private _buildDiscoveryPlans;
    private _getGatewayKey;
    private _getRootPath;
    private _getPathParts;
    private _incrementProgress;
    private askToContinueDiscovery;
    private _getOPCUATree;
    private _getCachedDiscovery;
    private _buildTreesByGatewayPaths;
    private _isTestMode;
    private _getDiscoveryConnectionTimeout;
    private _createNetworkTreeInGraph;
    private _getDataByGateway;
    private _getVariablesValues;
    private delay;
}
export declare const discover: SpinalDiscover;
export {};
