create or replace function set_updated_at() returns trigger as $$
begin
  new."updatedAt" = now();
  return new;
end;
$$ language plpgsql;

create or replace trigger "usersUpdatedAt" before update on "users"
  for each row execute function set_updated_at();

create or replace function move_guest_todos() returns trigger as $$
begin
  update "todos" set "userId" = u."primaryUserId"
    from "users" u
   where "todos"."userId" = u."id"
     and u."id" = new."id"
     and u."type" = 'guest'
     and u."primaryUserId" is not null;
  return null;
end;
$$ language plpgsql;

create or replace trigger "usersGuestMerged" after update of "primaryUserId" on "users"
  for each row execute function move_guest_todos();
