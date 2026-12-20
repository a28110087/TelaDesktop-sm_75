import { useQuery } from "@tanstack/react-query";
import { create } from "zustand";
import { api } from "./api";
import type { AccessInfo } from "./types";

/**
 * Local API access state.
 *
 * Two jobs:
 *  1. Fetch and describe how the API is reachable (`GET /api/system/access`).
 *  2. Own the "the request was rejected by the auth layer" state, so auth
 *     failures surface as a full page instead of a toast that scrolls away.
 */

/** Error codes the local API returns when a request is not authorized. */
export const AUTH_ERROR_CODES = ["ACCESS_DENIED", "AUTH_REQUIRED", "ACCESS_LOCKED"] as const;

export interface AuthErrorInfo {
  code: string;
  message: string;
  detail: string;
  status: number;
  at: number;
}

interface AuthGateState {
  error: AuthErrorInfo | null;
  report: (error: AuthErrorInfo) => void;
  clear: () => void;
}

/**
 * Auth gate. One error at a time: the newest rejection wins, because the
 * first one is usually just a symptom of the same broken credential.
 */
export const useAuthGate = create<AuthGateState>((set) => ({
  error: null,
  report: (error) => set({ error }),
  clear: () => set({ error: null }),
}));

export function isAuthErrorCode(code: string | null | undefined): boolean {
  return !!code && (AUTH_ERROR_CODES as readonly string[]).includes(code);
}

/**
 * Duck-typed check on the error code so callers do not have to import the
 * `ApiError` class (and so non-ApiError failures never trip the gate).
 */
export function isAuthError(error: unknown): boolean {
  if (!error || typeof error !== "object" || !("code" in error)) return false;
  const code = error.code;
  return typeof code === "string" && isAuthErrorCode(code);
}

/** Push an auth rejection into the gate. Non-auth errors are ignored. */
export function reportAuthError(error: unknown): void {
  if (!error || typeof error !== "object" || !("code" in error)) return;
  const code = error.code;
  if (typeof code !== "string" || !isAuthErrorCode(code)) return;
  const message = "message" in error && typeof error.message === "string" ? error.message : "";
  const detail = "detail" in error && typeof error.detail === "string" ? error.detail : "";
  const status = "status" in error && typeof error.status === "number" ? error.status : 0;
  useAuthGate.getState().report({
    code,
    message: message || "请求被本地服务拒绝",
    detail,
    status,
    at: Date.now(),
  });
}

/** Short, human explanation per auth error code. */
export function describeAuthError(code: string): { title: string; hint: string } {
  switch (code) {
    case "ACCESS_DENIED":
      return {
        title: "需要局域网访问口令",
        hint: "这台机器上的本地 API 已对局域网开放，远程访问必须带访问口令。在地址后加 ?k=<口令>，或让服务端设置 TELA_SHARED_SECRET。",
      };
    case "ACCESS_LOCKED":
      return {
        title: "访问尝试过多，已临时锁定",
        hint: "同一来源的失败次数超限，稍后再试；重启应用会清空计数。",
      };
    case "AUTH_REQUIRED":
      return {
        title: "会话凭据无效",
        hint: "本地 API 的会话凭据已失效（进程重启或 Cookie 丢失）。重新载入界面即可拿到新的会话。",
      };
    default:
      return {
        title: "请求被本地服务拒绝",
        hint: "本地 API 拒绝了这次请求，详情见下方。",
      };
  }
}

/** LAN access state of the local API. */
export function useAccessInfo(enabled = true) {
  return useQuery({
    queryKey: ["access"],
    queryFn: api.accessInfo,
    staleTime: 5_000,
    enabled,
  });
}

export type { AccessInfo };
