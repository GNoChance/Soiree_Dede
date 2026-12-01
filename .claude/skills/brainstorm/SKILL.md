---
name: brainstorm
description: Brainstorm d'idées pour Soirées de Dédé (jeux, événements, fonctionnalités) par débat automatique entre l'agent lead-tech-idees (propose) et l'agent avocat-du-diable (critique), puis synthèse en top 3. À utiliser quand l'utilisateur tape /brainstorm ou demande des idées à challenger.
argument-hint: <sujet, ex. « un jeu pour Noël à 6 joueurs »>
---

# /brainstorm — débat d'idées lead tech vs avocat du diable

Sujet : `$ARGUMENTS`. S'il est vide ou trop flou, demander le sujet en **une** question courte, puis continuer.

Tu orchestres ; tu ne génères pas les idées toi-même. Transmets les textes **tels quels** entre agents (pas de reformulation, pas de lecture du repo de ton côté).

## Étapes
1. **Idées** — Agent `lead-tech-idees` : « Sujet : <sujet>. Contraintes données par l'utilisateur : <s'il y en a>. Propose tes idées au format prévu. »
2. **Critique** — Agent `avocat-du-diable` : « Sujet : <sujet>. Voici les idées à passer au crible : <texte complet de l'étape 1> ».
3. **Réponse** — Reprendre le **même** agent lead-tech (SendMessage vers son id/nom, pour garder son contexte ; à défaut un nouvel appel Agent avec les deux textes) : « Voici les critiques : <texte complet de l'étape 2>. Défends, ajuste ou abandonne chaque idée. »
4. **Synthèse à l'utilisateur** (c'est toi qui l'écris, court) :
   - **Top 3** : pour chaque idée retenue → nom, pitch en une phrase, pourquoi ça marche, risque principal, effort S/M/L, première étape concrète.
   - Une ligne : les idées écartées et pourquoi en quelques mots.
   - Ta recommandation (laquelle faire en premier).
   - Finir par : « Laquelle on creuse ? (ou « relance sur … » pour un nouveau tour) ».

## Ensuite
- « Creuse l'idée N » → un tour de plus ciblé (étapes 2 et 3 sur cette seule idée), puis synthèse détaillée.
- Idée choisie pour être construite → brainstorming de conception puis plan (superpowers:brainstorming → writing-plans), et délégation à `sonnet-dev`.

## Économie de tokens
- 3 appels d'agents par tour, pas plus, sauf demande.
- Ne pas recopier les échanges bruts à l'utilisateur : seulement la synthèse (il peut demander le détail).
