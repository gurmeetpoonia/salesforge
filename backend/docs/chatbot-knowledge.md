# Chatbot CRM knowledge

The chat controller adds product guidance from `services/chatKnowledgeService.js`
to Gemini's system instruction. The service ranks CRM topics against the current
message and recent user messages, then includes up to four relevant topics.

The initial catalog is based on the app's sidebar/routes and documented lead
import behavior. Keep entries factual and update them when CRM navigation or
behavior changes. Add aliases users may naturally type, include verified page
paths, and avoid promising access to live account data or actions the chatbot
cannot perform.

The chat widget sends the current route so answers can acknowledge the page
already open without implying access to its records. It preserves plain-text
line breaks for ordered steps; avoid Markdown syntax in model responses.

Signed-in users can save conversations to their SalesForge account, reopen or
delete them from Saved chats, and edit a prior user prompt to regenerate the
rest of that conversation. Conversation records are scoped to their owner and
are removed when that user account is deleted.

Response instructions ask Gemini to answer directly, give ordered and
verifiable troubleshooting steps, ask a focused question when required
information is missing, and distinguish confirmed product facts from uncertain
possibilities.

Run the focused checks from `backend/` with:

```sh
node --test test/chatKnowledgeService.test.js
node --test test/chatConversationService.test.js
```
