"use client";

import React, { createContext, useContext } from "react";
import {
  AppAction,
  AppModule,
  canApproveAnything,
  canApproveEstimationStage,
  canPerform,
  canViewCosts,
  canViewPrices,
  CrmPanelId,
  getAllowedCrmPanels,
  needsApprovalReason,
  UserExtraAccess,
} from "@/lib/permissions";

interface RoleContextValue {
  role: string;
  extraAccess: UserExtraAccess;
}

const RoleCtx = createContext<RoleContextValue>({ role: "VIEWER", extraAccess: {} });

export function RoleProvider({
  role,
  extraAccess = {},
  children,
}: {
  role: string;
  extraAccess?: UserExtraAccess;
  children: React.ReactNode;
}) {
  return <RoleCtx.Provider value={{ role, extraAccess }}>{children}</RoleCtx.Provider>;
}

export function usePermissions() {
  const { role, extraAccess } = useContext(RoleCtx);
  const allowedPanels = getAllowedCrmPanels(role, extraAccess);
  return {
    role,
    extraAccess,
    allowedPanels,
    canSeeCrmPanel: (panel: CrmPanelId) => allowedPanels.includes(panel),
    showPrices: canViewPrices(role, false, extraAccess),
    showCosts: canViewCosts(role, false, extraAccess),
    canApproveStage: (stage: "MANAGER" | "GENERAL_MANAGER") => canApproveEstimationStage(role, stage),
    needsReason: needsApprovalReason(role),
    canApproveAnything: canApproveAnything(role),
    can: (module: AppModule, action: AppAction) => canPerform(role, module, action),
  };
}
