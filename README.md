# foam-tools

A Claude Code plugin marketplace. It lists three plugins. Each plugin lives in its own repo.

| Plugin | What it does | Repo |
|---|---|---|
| `foam-type-check` | Type-checks FOAM3 model code after each edit. | [ajeetgill/foam-type-check](https://github.com/ajeetgill/foam-type-check) |
| `agent-checks` | Checks the lines a change adds and the end of each turn, in any git repo. | [ajeetgill/agent-checks](https://github.com/ajeetgill/agent-checks) |
| `foam-checks` | foam3 checks on top of `agent-checks`: trap rules, class lint, test gate. | [ajeetgill/agent-checks](https://github.com/ajeetgill/agent-checks) |

## Install

In Claude Code, add the marketplace once:

```
/plugin marketplace add ajeetgill/foam-tools
```

Then install the plugins you want:

```
/plugin install foam-type-check@foam-tools
/plugin install foam-checks@foam-tools
```

`foam-checks` brings `agent-checks` with it. For a repo that is not a foam3 app, install `agent-checks@foam-tools`.

## Moving from the old address

The marketplace used to be added with `/plugin marketplace add ajeetgill/foam-type-check`. That still works. To
move to this address, remove the old one first, because both have the same name:

```
/plugin marketplace remove foam-tools
/plugin marketplace add ajeetgill/foam-tools
```

Then install your plugins again.

## Licence

Apache-2.0. Each plugin's licence is in its own repo.
