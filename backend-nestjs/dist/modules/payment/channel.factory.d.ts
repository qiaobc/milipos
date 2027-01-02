import { PaymentChannel } from './channel.interface';
import { CashChannel } from './channels/cash.channel';
import { JucaiChannel } from './channels/jucai.channel';
import { CongmingChannel } from './channels/congming.channel';
import { TaimiChannel } from './channels/taimi.channel';
import { JingyoumiChannel } from './channels/jingyoumi.channel';
export declare class ChannelFactory {
    private channels;
    constructor(cash: CashChannel, jucai: JucaiChannel, congming: CongmingChannel, taimi: TaimiChannel, jingyoumi: JingyoumiChannel);
    register(channel: PaymentChannel): void;
    get(code: string): PaymentChannel;
}
