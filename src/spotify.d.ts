// The same-origin OAuth and HTTP module lives in dist/spotify.js.
export function api(path: string, method?: string, payload?: unknown): Promise<unknown>
export function token(): Promise<string>
export function authorized(): boolean
export function getClientId(): string
export function authorize(clientId: string, reviewAccount?: boolean): Promise<void>
export function logout(): void
export function signOut(): void
export const logoutURL: string
export function profile(): Promise<string>
export function cachedName(): string
export function needsSetup(): boolean
