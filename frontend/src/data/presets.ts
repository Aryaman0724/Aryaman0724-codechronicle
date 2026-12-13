import type { CommitInput, EdgeInput } from "../api/codechronicle";

export interface DoomsdayPreset {
  id: string;
  name: string;
  description: string;
  originId: string;
  maxDepth: number;
  edges: EdgeInput[];
  churnByNode: Record<string, number>;
}

export interface CrimeScenePreset {
  id: string;
  name: string;
  description: string;
  filePath: string;
  commits: CommitInput[];
}

export const DOOMSDAY_PRESETS: DoomsdayPreset[] = [
  {
    id: "payment-cascade",
    name: "Payment Core Cascade",
    description: "3-wave dependency fan-out from billing.charge_customer with high-churn gateway routes.",
    originId: "billing.charge_customer",
    maxDepth: 3,
    edges: [
      { source: "payment.processor.run", target: "billing.charge_customer", edge_type: "calls" },
      { source: "subscription.renew", target: "billing.charge_customer", edge_type: "calls" },
      { source: "refund.workflow", target: "billing.charge_customer", edge_type: "imports" },
      { source: "checkout.api.create_order", target: "payment.processor.run", edge_type: "calls" },
      { source: "webhook.stripe_handler", target: "subscription.renew", edge_type: "calls" },
      { source: "mobile.bff.checkout", target: "checkout.api.create_order", edge_type: "calls" },
      { source: "admin.portal.refunds", target: "refund.workflow", edge_type: "imports" },
      { source: "reporting.ledger_sync", target: "webhook.stripe_handler", edge_type: "imports" },
    ],
    churnByNode: {
      "billing.charge_customer": 34,
      "payment.processor.run": 92,
      "subscription.renew": 48,
      "refund.workflow": 19,
      "checkout.api.create_order": 135,
      "webhook.stripe_handler": 64,
      "mobile.bff.checkout": 110,
      "admin.portal.refunds": 14,
      "reporting.ledger_sync": 27,
    },
  },
  {
    id: "auth-blast",
    name: "Auth Token Verification",
    description: "Deep 4-wave cascade across session middleware, API gateways, and background workers.",
    originId: "auth.verify_jwt",
    maxDepth: 4,
    edges: [
      { source: "middleware.require_user", target: "auth.verify_jwt", edge_type: "calls" },
      { source: "oauth.refresh_flow", target: "auth.verify_jwt", edge_type: "calls" },
      { source: "routes.billing", target: "middleware.require_user", edge_type: "imports" },
      { source: "routes.projects", target: "middleware.require_user", edge_type: "imports" },
      { source: "cli.session_exchange", target: "oauth.refresh_flow", edge_type: "calls" },
      { source: "frontend.api_proxy", target: "routes.billing", edge_type: "calls" },
      { source: "audit.exporter", target: "routes.projects", edge_type: "imports" },
    ],
    churnByNode: {
      "auth.verify_jwt": 22,
      "middleware.require_user": 78,
      "oauth.refresh_flow": 54,
      "routes.billing": 62,
      "routes.projects": 31,
      "cli.session_exchange": 18,
      "frontend.api_proxy": 95,
      "audit.exporter": 12,
    },
  },
];

export const CRIME_SCENE_PRESETS: CrimeScenePreset[] = [
  {
    id: "processor-spike",
    name: "Payment Processor Churn Spike",
    description: "6 commits on app/payments/processor.py featuring a large emergency refactor spike.",
    filePath: "app/payments/processor.py",
    commits: [
      {
        sha: "a1b2c3d4e5f6001",
        author: "arya",
        committed_at: "2026-12-02T09:15:00Z",
        file_path: "app/payments/processor.py",
        lines_added: 18,
        lines_deleted: 4,
      },
      {
        sha: "b2c3d4e5f6a7002",
        author: "sam",
        committed_at: "2026-12-04T14:22:00Z",
        file_path: "app/payments/processor.py",
        lines_added: 32,
        lines_deleted: 12,
      },
      {
        sha: "c3d4e5f6a7b8003",
        author: "maya",
        committed_at: "2026-12-06T18:05:00Z",
        file_path: "app/payments/processor.py",
        lines_added: 11,
        lines_deleted: 7,
      },
      {
        sha: "d4e5f6a7b8c9004",
        author: "sam",
        committed_at: "2026-12-09T23:41:00Z",
        file_path: "app/payments/processor.py",
        lines_added: 164,
        lines_deleted: 98,
      },
      {
        sha: "e5f6a7b8c9d0005",
        author: "arya",
        committed_at: "2026-12-10T11:08:00Z",
        file_path: "app/payments/processor.py",
        lines_added: 45,
        lines_deleted: 29,
      },
      {
        sha: "f6a7b8c9d0e1006",
        author: "maya",
        committed_at: "2026-12-12T16:30:00Z",
        file_path: "app/payments/processor.py",
        lines_added: 9,
        lines_deleted: 5,
      },
    ],
  },
  {
    id: "auth-guard-churn",
    name: "Auth Guard Hotfix Sequence",
    description: "Rapid consecutive edits on app/auth/guard.py across 4 commits.",
    filePath: "app/auth/guard.py",
    commits: [
      {
        sha: "1122334455aa001",
        author: "devon",
        committed_at: "2026-12-05T10:00:00Z",
        file_path: "app/auth/guard.py",
        lines_added: 24,
        lines_deleted: 6,
      },
      {
        sha: "2233445566bb002",
        author: "arya",
        committed_at: "2026-12-07T15:30:00Z",
        file_path: "app/auth/guard.py",
        lines_added: 88,
        lines_deleted: 41,
      },
      {
        sha: "3344556677cc003",
        author: "devon",
        committed_at: "2026-12-08T01:12:00Z",
        file_path: "app/auth/guard.py",
        lines_added: 14,
        lines_deleted: 19,
      },
      {
        sha: "4455667788dd004",
        author: "sam",
        committed_at: "2026-12-11T13:45:00Z",
        file_path: "app/auth/guard.py",
        lines_added: 6,
        lines_deleted: 3,
      },
    ],
  },
];

