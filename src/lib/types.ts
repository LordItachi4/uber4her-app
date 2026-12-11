export type Role = 'rider' | 'driver' | 'admin';
export type PassengerType = 'woman' | 'girl' | 'man' | 'boy';
export type Passenger = { name: string; type: PassengerType };
export type RideStatus = 'requested' | 'accepted' | 'arrived' | 'in_progress' | 'completed' | 'cancelled';
export type PaymentMethod = 'cash' | 'eft' | 'ewallet';

export type Profile = {
  id: string;
  full_name: string;
  phone: string;
  role: Role;
  blocked: boolean;
  rating_avg?: number | null;
  rating_count?: number;
};

export type Driver = {
  id: string;
  car_make: string;
  car_colour: string;
  plate: string;
  permit_number: string;
  permit_expiry: string;
  prdp_expiry: string;
  roadworthy_expiry: string;
  insurance_expiry: string;
  police_clearance_date: string;
  status: 'pending' | 'approved' | 'suspended';
  admin_note: string | null;
  is_online: boolean;
  lat: number | null;
  lng: number | null;
  location_at: string | null;
  min_fare?: number | null; // her own lowest fare (never below the platform minimum)
  selfie_path?: string | null; // private storage path of her selfie
  selfie_at?: string | null;
  id_number?: string | null; // Namibian ID, 11 digits
  licence_expiry?: string | null; // driver's licence card
  approved_by?: string | null;
};

export type Ride = {
  id: string;
  code: string;
  rider_id: string;
  driver_id: string | null;
  pickup_area: string | null;
  pickup_text: string;
  pickup_lat: number | null;
  pickup_lng: number | null;
  dropoff_area: string | null;
  dropoff_text: string;
  dropoff_lat: number | null;
  dropoff_lng: number | null;
  scheduled_at: string | null;
  payment_method: PaymentMethod;
  passengers: Passenger[];
  trusted_contact_name: string | null;
  trusted_contact_phone: string | null;
  notes: string | null;
  status: RideStatus;
  cancelled_by: 'rider' | 'driver' | 'admin' | null;
  cancel_reason: string | null;
  fare_estimate: number | null;
  offered_fare: number;
  fare: number | null;
  paid?: boolean;
  paid_at?: string | null;
  quote_id?: string | null;
  recommended_fare?: number | null;
  minimum_fare?: number | null;
  max_offer?: number | null;
  max_counter?: number | null;
  distance_km?: number | null;
  duration_min?: number | null;
  price_multiplier?: number | null;
  commission_pct?: number | null;
  driver_earnings?: number | null;
  offer_changes?: number;
  created_at: string;
};

export type NegotiationAction =
  | 'requested' | 'offer_changed' | 'driver_accepted' | 'driver_countered' | 'driver_passed' | 'driver_withdrew'
  | 'rider_declined' | 'rider_accepted' | 'fare_agreed' | 'fare_change_proposed' | 'fare_change_accepted'
  | 'fare_change_rejected' | 'cancelled';

export type NegotiationEvent = {
  id: number | string;
  ride_id: string;
  actor_id: string | null;
  actor_role: 'rider' | 'driver' | 'admin' | 'system';
  action: NegotiationAction;
  amount: number | null;
  details: Record<string, unknown>;
  created_at: string;
};

export type FareChangeRequest = {
  id: string;
  ride_id: string;
  proposed_by: string;
  amount: number;
  reason: string;
  status: 'pending' | 'accepted' | 'rejected' | 'cancelled';
  created_at: string;
  responded_at: string | null;
};

export type Rating = { id: string; ride_id: string; rater_id: string; ratee_id: string; stars: number; comment: string | null; created_at: string };

export type RideOffer = {
  id: string;
  ride_id: string;
  driver_id: string;
  amount: number;
  status: 'pending' | 'chosen' | 'declined' | 'withdrawn' | 'rejected';
  counter_count?: number;
  created_at: string;
};

export const PASSENGER_LABEL: Record<PassengerType, string> = {
  woman: 'Woman',
  girl: 'Girl (under 18)',
  man: 'Man',
  boy: 'Boy (under 18)',
};

export const PAYMENT_LABEL: Record<PaymentMethod, string> = { cash: 'Cash', eft: 'EFT', ewallet: 'eWallet' };

export const STATUS_LABEL: Record<RideStatus, string> = {
  requested: 'Waiting for offers',
  accepted: 'Driver on the way',
  arrived: 'Driver has arrived',
  in_progress: 'On the trip',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

export const ACTIVE: RideStatus[] = ['requested', 'accepted', 'arrived', 'in_progress'];
