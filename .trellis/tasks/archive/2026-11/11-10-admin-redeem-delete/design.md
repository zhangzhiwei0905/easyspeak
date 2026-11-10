# 兑换码安全删除设计

## List Contract

`GET /admin/redeem-codes` keeps `code_masked` and adds `delete_ref`.

`delete_ref` format:

```text
{last4}-{first32(HMAC-SHA256(JWT_SECRET_KEY, "redeem-delete:{full_code}"))}
```

It is stable for the current application secret, opaque, and cannot be reversed into the code. The last four characters are already present in the masked display value.

## Delete Contract

`DELETE /admin/redeem-codes/{delete_ref}` is protected by `verify_admin`.

- Validate the reference format.
- Query candidates by code suffix from the reference.
- Compare the recomputed HMAC with `hmac.compare_digest`.
- Return 404 when no row matches.
- Return 409 when `used_by` or `used_at` is set.
- Delete only unused rows and commit.

Success:

```json
{ "status": "ok", "delete_ref": "BBBB-0123..." }
```

## Frontend

- Add an action column with a trash icon button.
- Used rows show a disabled action with an “已使用，不可删除” title.
- Unused rows open `Confirm`, then call `adminApi.del`.
- On success, refresh the current page; if deleting the last row on a non-first page, move back one page.
- On 409/404, show backend feedback and refresh.

## Why not pass the full code

- Full codes are intentionally available only in the generation response.
- Base64 or a masked suffix is not a secure identity and may collide.
- HMAC lookup preserves that boundary without a schema migration.

## Tests

- Backend: list includes opaque ref and no plaintext; delete unused succeeds; used and unknown refs fail; admin key required.
- Frontend: used action disabled, unused confirmation, DELETE path, refresh, and last-row pagination behavior.
