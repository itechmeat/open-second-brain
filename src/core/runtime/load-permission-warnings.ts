/**
 * The loader of the writer of permission warnings, for the host record of a
 * doctor pass. The writer reads the configuration and the store identity, so
 * it loads at its point of use and never with the door of the module.
 */
export const loadPermissionWarnings = (): Promise<
  Pick<typeof import("./permission-warnings.ts"), "permissionWarningSinkFor">
> => import("./permission-warnings.ts");
