export const APP_VERSION = "v4.11.28";

declare const __BUILD_REVISION__:string;
declare const __UI_REVISION__:string;
export const BUILD_REVISION=typeof __BUILD_REVISION__==='string'?__BUILD_REVISION__:'v4.11.28-candidate (unbuilt)';
export const UI_REVISION=typeof __UI_REVISION__==='string'?__UI_REVISION__:'unbuilt';
