import { OpenService } from './open.service';
import { ProductService } from '../product/product.service';
import { SupplyService } from '../supply/supply.service';
import { OrderService } from '../order/order.service';
import { MemberService } from '../member/member.service';
import { OrganizationService } from '../organization/organization.service';
export declare class OpenController {
    private readonly product;
    private readonly supply;
    private readonly order;
    private readonly member;
    private readonly organization;
    private readonly open;
    constructor(product: ProductService, supply: SupplyService, order: OrderService, member: MemberService, organization: OrganizationService, open: OpenService);
    private noteRows;
    products(q: any, req: any): Promise<any>;
    stocks(q: any, req: any): Promise<any>;
    orders(q: any, req: any): Promise<any>;
    members(q: any, req: any): Promise<{
        total: any;
        page: any;
        size: any;
        records: any;
    }>;
    stores(q: any, req: any): Promise<{
        total: any;
        page: number;
        size: number;
        records: any;
    }>;
}
