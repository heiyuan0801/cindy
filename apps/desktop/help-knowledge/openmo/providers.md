---
id: providers
title: Model providers and API keys
summary: Authorize or change model access, connect an OpenMo API key, use other providers or troubleshoot an empty list.
tab: providers
---
Open the account menu to authorize models or change the billing key on openmo.dev. Signing in without model access only connects the profile and balance. Refresh the model list after granting access.

For manual setup, get a key for the desired group at https://openmo.dev/keys and enter it only in the provider form. In Settings > Providers choose OpenMo for an OpenAI group (Responses) or OpenMo · Claude for an Anthropic group (Messages). OpenMo reads the available models from https://openmo.dev/v1/models. If there are no models, check access, group type, key status and network before refreshing.

Other providers, supported local runtimes and custom endpoints remain independent. Select an enabled model from the composer. An OpenMo key belongs only in the matching OpenMo provider. Never paste it in chat, support tickets, screenshots or a URL.
