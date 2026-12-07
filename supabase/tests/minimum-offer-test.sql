\set ON_ERROR_STOP 0
grant all on all tables in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
\echo 'suggested fares (expect 125 Katutura->Maerua Mall, 50 Klein Windhoek->Eros, 505 CBD->airport):'
select suggested_fare(-22.52,17.06,-22.59,17.09) a, suggested_fare(-22.565,17.1,-22.553,17.095) b, suggested_fare(-22.57,17.0836,-22.48,17.47) c;
select minimum_offer(100) as min_for_100, minimum_offer(125) as min_for_125;
insert into auth.users values ('00000000-0000-0000-0000-00000000000b','rider@x','{"full_name":"Rider B","phone":"2"}');
set role authenticated; set request.uid='00000000-0000-0000-0000-00000000000b';
\echo 'EXPECT ERROR: N$30 offer on a N$125 trip, even with a fake low estimate'
insert into rides (rider_id,pickup_text,pickup_lat,pickup_lng,dropoff_text,dropoff_lat,dropoff_lng,payment_method,offered_fare,fare_estimate,passengers)
 values ('00000000-0000-0000-0000-00000000000b','Katutura',-22.52,17.06,'Maerua',-22.59,17.09,'cash',30,40,'[{"name":"B","type":"woman"}]');
\echo 'N$88 (70% of 125, rounded up) is accepted; server sets the estimate:'
insert into rides (id,rider_id,pickup_text,pickup_lat,pickup_lng,dropoff_text,dropoff_lat,dropoff_lng,payment_method,offered_fare,fare_estimate,passengers)
 values ('30000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000b','Katutura',-22.52,17.06,'Maerua',-22.59,17.09,'cash',88,40,'[{"name":"B","type":"woman"}]')
 returning offered_fare, fare_estimate;
\echo 'EXPECT ERROR: lowering to N$60'
select offered_fare from change_offer('30000000-0000-0000-0000-000000000001', 60);
select offered_fare from change_offer('30000000-0000-0000-0000-000000000001', 100);
