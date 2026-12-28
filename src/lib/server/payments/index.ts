import "server-only";
import { isDemo } from "@/lib/demo";
import { env } from "@/lib/env";
import { FakeGateway } from "./fake-gateway";
import { StripeGateway } from "./stripe-gateway";
import type { PaymentGateway } from "./types";

let gateway: PaymentGateway | null = null;

export function getGateway(): PaymentGateway {
  if (gateway) return gateway;
  // デモでは、鍵が入っていても本物の決済につながない
  gateway = env().PAYMENT_GATEWAY === "fake" || isDemo() ? new FakeGateway() : new StripeGateway();
  return gateway;
}

export type { PaymentGateway } from "./types";
