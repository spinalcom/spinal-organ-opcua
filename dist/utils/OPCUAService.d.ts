/// <reference types="node" />
import { UserIdentityInfo, NodeId, DataValue, ClientMonitoredItemBase } from "node-opcua";
import { EventEmitter } from "events";
import { IOPCNode } from "../interfaces/OPCNode";
import { SpinalOPCUADiscoverModel } from "spinal-model-opcua";
import { ITreeOption } from "../interfaces/ITreeOption";
type CovCallbackType = (node: IOPCNode, data: {
    value: any;
    dataType: string;
}, monitorItem: ClientMonitoredItemBase) => void;
export declare class OPCUAConnectionError extends Error {
    constructor(endpointUrl: string, error: unknown);
}
export declare class OPCUAConnectionTimeoutError extends OPCUAConnectionError {
    constructor(endpointUrl: string, timeoutMs: number);
}
export declare class OPCUAService extends EventEmitter {
    private client?;
    private session?;
    private subscription?;
    private userIdentity;
    verbose: boolean;
    private endpointUrl;
    private monitoredItemsData;
    private maxNodesPerRead?;
    private connectionPromise?;
    private connectionAttemptId;
    private clientAlarms;
    private _discoverModel;
    isVariable: typeof OPCUAService.isVariable;
    constructor(url: string, model?: SpinalOPCUADiscoverModel);
    setDiscoverModel(model: SpinalOPCUADiscoverModel): void;
    private createClient;
    private _listenClientEvents;
    checkAndReestablishConnection(userIdentity?: UserIdentityInfo, timeoutMs?: number): Promise<void>;
    private _waitForConnectionWithTimeout;
    disconnect(): Promise<void>;
    private _createSession;
    private _listenSessionEvent;
    private createSubscription;
    private connect;
    private _restoreCovMonitoring;
    getTree(options?: ITreeOption): Promise<{
        tree: IOPCNode;
        variables: string[];
    } | void>;
    private _fetchBatchingLimits;
    readNode(node: IOPCNode | IOPCNode[]): Promise<DataValue[]>;
    getNodePath(nodeId: string | NodeId): Promise<string>;
    readNodeValue(node: IOPCNode | IOPCNode[]): Promise<({
        dataType: string;
        value: any;
    } | null)[]>;
    readNodeValueWithInvalidNodeIds(node: IOPCNode | IOPCNode[]): Promise<{
        values: ({
            dataType: string;
            value: any;
        } | null)[];
        invalidNodeIds: Set<string>;
    }>;
    private _getMaxNodesPerRead;
    writeNode(node: IOPCNode, value: any): Promise<any>;
    monitorItem(nodes: IOPCNode | IOPCNode[], callback: CovCallbackType, isReconnection?: boolean, onMonitorItem?: (item: ClientMonitoredItemBase) => void): Promise<void>;
    private _monitorNodeGroup;
    getNodeByPath(nodePath?: string): Promise<IOPCNode | void>;
    getNodeIdByPath(nodePath?: string): Promise<string | void>;
    static isVariable(node: IOPCNode): boolean;
    isObject(node: IOPCNode): boolean;
    getNodesNewInfoByPath(nodes: IOPCNode | IOPCNode[]): Promise<IOPCNode[]>;
    private _listenMonitoredItemEvents;
    private _browseNode;
    private _browseUsingBrowseDescription;
    private _addNodeToNodesObject;
    private _getPossibleDataType;
    private readNodeDescription;
    private _getNodeParent;
    private _getDiscoverStarterData;
    private _convertObjToTree;
    private _getEntryPoint;
    private _formatReference;
    private _formatDataValue;
    private _formatRealValue;
    private _readBrowseName;
    searchNodeUsingTreeBrowse(path?: string): Promise<IOPCNode | void>;
    private _splitNumericAndNonNumericNodes;
}
export default OPCUAService;
