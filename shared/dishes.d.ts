export const DISHES: Record<string, string>;
export function isDish(name: unknown): name is string;
export function dishOf(activity: { kind?: string; name?: string; dish?: string | null; description?: string }): string | null;
