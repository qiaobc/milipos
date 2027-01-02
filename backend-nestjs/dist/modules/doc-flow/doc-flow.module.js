"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.DocFlowModule = void 0;
const common_1 = require("@nestjs/common");
const doc_flow_controller_1 = require("./doc-flow.controller");
const doc_flow_service_1 = require("./doc-flow.service");
let DocFlowModule = class DocFlowModule {
};
exports.DocFlowModule = DocFlowModule;
exports.DocFlowModule = DocFlowModule = __decorate([
    (0, common_1.Module)({
        controllers: [doc_flow_controller_1.DocFlowController],
        providers: [doc_flow_service_1.DocFlowService],
        exports: [doc_flow_service_1.DocFlowService],
    })
], DocFlowModule);
//# sourceMappingURL=doc-flow.module.js.map