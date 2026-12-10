import { api } from "../../api";

export type RegistryBreakdown = {
  generated_at: string;
  snapshot_consistent: boolean;
  property_types: Record<string, number>;
  property_puroks: Record<string, number>;
  household_puroks: Record<string, number>;
  family_puroks: Record<string, number>;
  resident_puroks: Record<string, number>;
};

export async function loadRegistryBreakdown(signal: AbortSignal) {
  const { data } = await api.get<RegistryBreakdown>(
    "housing-locations/registry-breakdown/",
    { signal },
  );
  return data;
}
