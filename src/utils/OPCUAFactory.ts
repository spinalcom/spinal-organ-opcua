import { Model } from "spinal-core-connectorjs";
import OPCUAService from "./OPCUAService";
import { SpinalOPCUADiscoverModel } from "spinal-model-opcua";

export class OPCUAFactory {
	private static services: { [key: string]: OPCUAService } = {};

	static getOPCUAInstance(url: string, model?: SpinalOPCUADiscoverModel): OPCUAService {
		if (this.services[url]) {
			if (model) this.services[url].setDiscoverModel(model);
			return this.services[url];
		}

		const opcuaService = new OPCUAService(url, model);
		this.services[url] = opcuaService;
		return opcuaService;
	}

	static resetOPCUAInstance(url: string) {
		if (this.services[url]) {
			delete this.services[url];
		}
	}
}

export default OPCUAFactory;
