"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const SpinalNetworkUtils_1 = require("./SpinalNetworkUtils");
const worker_threads_1 = require("worker_threads");
(async () => {
    try {
        const spinalNetworkUtils = SpinalNetworkUtils_1.SpinalNetworkUtils.getInstance();
        const result = await spinalNetworkUtils.initSpinalListenerModel(worker_threads_1.workerData.listenerData);
        worker_threads_1.parentPort?.postMessage({ ok: true, result });
    }
    catch (error) {
        worker_threads_1.parentPort?.postMessage({ ok: false, error: error?.message || "Worker initialization failed" });
    }
})();
//# sourceMappingURL=initDeviceWorker.js.map