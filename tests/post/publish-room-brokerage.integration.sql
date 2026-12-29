begin;

insert into auth.users(id) values ('5e660edf-3a31-41a5-bee6-07ba2daaf12d');

select set_config('brokerage.locality', l.id::text, true)
from private.localities l join private.cities c on c.id = l.city_id
where c.slug = 'pune' and c.public_enabled limit 1;

create temporary table brokerage_cases (
  name text primary key,
  charge jsonb,
  expected_state text,
  expected_amount integer,
  expected_broker boolean,
  listing_id uuid
);
insert into brokerage_cases(name, charge, expected_state, expected_amount, expected_broker) values
  ('omitted', null, 'zero', null, false),
  ('explicit zero', '{"state":"zero","amount_inr":null}', 'zero', null, false),
  ('zero amount', '{"state":"amount","amount_inr":0}', 'amount', 0, false),
  ('positive amount', '{"state":"amount","amount_inr":2500}', 'amount', 2500, true),
  ('negative', '{"state":"amount","amount_inr":-1}', null, null, null),
  ('fractional', '{"state":"amount","amount_inr":2.5}', null, null, null),
  ('string', '{"state":"amount","amount_inr":"2500"}', null, null, null),
  ('missing amount', '{"state":"amount","amount_inr":null,"multiplier_months":1,"multiplier_basis":"room"}', null, null, null),
  ('unknown', '{"state":"unknown","amount_inr":null}', null, null, null),
  ('included', '{"state":"included","amount_inr":null}', null, null, null);
grant select, update on brokerage_cases to authenticated;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"5e660edf-3a31-41a5-bee6-07ba2daaf12d"}', true);

do $$
declare
  fixture record;
  review jsonb := jsonb_build_object(
    'title', 'Brokerage fixture', 'locality_id', current_setting('brokerage.locality'),
    'point', jsonb_build_array(73.78, 18.55),
    'contact', '{"channel":"telegram","handle":"brokerage_fixture"}'::jsonb);
  base_charges jsonb := '[{"type":"rent","state":"amount","amount_inr":14500,"due":"monthly","multiplier_months":null,"multiplier_basis":null,"first_payment_at_signing":true}]';
  brokerage jsonb := '{"type":"brokerage","due":"signing","multiplier_months":null,"multiplier_basis":null,"first_payment_at_signing":null}';
  charges jsonb;
  submission_key uuid;
  result jsonb;
begin
  for fixture in select * from brokerage_cases order by name loop
    charges := base_charges;
    if fixture.charge is not null then
      charges := charges || jsonb_build_array(brokerage || fixture.charge);
    end if;
    submission_key := gen_random_uuid();
    begin
      result := public.publish_room(submission_key, review || jsonb_build_object('charges', charges));
      if fixture.expected_state is null then
        raise exception 'Accepted invalid brokerage case: %', fixture.name;
      end if;
      if public.publish_room(submission_key, '{}'::jsonb) is distinct from result then
        raise exception 'Retry returned a different listing for %', fixture.name;
      end if;
      update brokerage_cases set listing_id = (result->>'id')::uuid where name = fixture.name;
    exception when invalid_parameter_value then
      if fixture.expected_state is not null then raise; end if;
    end;
  end loop;
end
$$;

reset role;

do $$
declare
  fixture record;
begin
  for fixture in select * from brokerage_cases where expected_state is not null loop
    if not exists (
      select 1 from private.listings
      where id = fixture.listing_id and state = 'pending_review' and is_broker = fixture.expected_broker
    ) then raise exception 'Unexpected listing state or broker flag for %', fixture.name; end if;

    if (select count(*) from private.listing_charges where listing_id = fixture.listing_id and type = 'brokerage') <> 1
      or not exists (
        select 1 from private.listing_charges where listing_id = fixture.listing_id and type = 'brokerage'
          and state::text = fixture.expected_state and due = 'signing'
          and amount_inr is not distinct from fixture.expected_amount
      )
    then raise exception 'Unexpected stored brokerage for %', fixture.name; end if;
  end loop;
end
$$;

rollback;
