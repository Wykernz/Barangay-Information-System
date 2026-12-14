export type HousingUnit = {
  id: string;
  reference: string;
  label: string;
  house_number: string;
  address_text: string;
  purok_sitio?: string;
  property_type?: string;
  is_active: boolean;
};
