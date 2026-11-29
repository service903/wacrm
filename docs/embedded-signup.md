# Connect WhatsApp (Meta Embedded Signup)

Settings → WhatsApp shows a **Connect WhatsApp with Meta** card when the
deployment is set up as a Meta **Tech Provider**. A customer logs into
their own Facebook in Meta's popup, picks or creates their business and
WhatsApp account, verifies a number and clicks Finish. The CRM then:

1. swaps the one-time code for the customer's business token
   (server-side, with the app secret);
2. checks the number belongs to the WhatsApp Business Account;
3. registers the number with the 6-digit PIN the admin chose;
4. subscribes the WhatsApp Business Account to the app's webhook;
5. stores the token encrypted, exactly as the manual form does.

The manual "API credentials" form keeps working for numbers connected
through the operator's original app (for example a number shared with
Odoo).

## Environment variables

| Variable | Secret? | What it is |
|---|---|---|
| `META_ES_APP_ID` | no | App ID of the Tech Provider app |
| `META_ES_CONFIG_ID` | no | Facebook Login for Business configuration ID (login variation "WhatsApp Embedded Signup") |
| `META_ES_APP_SECRET` | **yes** | App secret of the Tech Provider app. Also accepted for webhook signatures, so it does not need adding to `META_APP_SECRET` |
| `META_WEBHOOK_VERIFY_TOKEN` | **yes** | Any long random string. Used as the Verify token when configuring the Tech Provider app's webhook, before any customer exists |

The card stays hidden until the first three are all set.

## Meta app setup

- App type Business, use case "Connect with customers through WhatsApp",
  marked as Tech Provider, business verified.
- Facebook Login for Business → Settings: Client OAuth login, Web OAuth
  login, Enforce HTTPS and Login with the JavaScript SDK on; the CRM's
  domain in "Allowed domains for the JavaScript SDK".
- WhatsApp → Configuration: callback URL
  `https://<your-crm-domain>/api/whatsapp/webhook`, verify token =
  `META_WEBHOOK_VERIFY_TOKEN`, subscribe to `messages`,
  `message_template_status_update` and `account_update`.
- Until App Review grants advanced access to `whatsapp_business_management`
  and `whatsapp_business_messaging`, only people with a role on the app
  can complete the signup.

## Not supported yet

Coexistence (keeping the WhatsApp Business app on the same number). The
card tells the customer to use a number that isn't on the Business app.
