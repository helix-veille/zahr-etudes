# ZAHR Études — tuteur IA pour réviser

Un chat façon Claude, aux couleurs de ZAHR, pour 4 personnes qui partagent ta clé API Claude.

- Import de PDF et de captures d'écran : bouton ＋, glisser-déposer, ou **Ctrl+V** pour coller une capture.
- Modes : question libre, *Explique-moi*, *Fiche de révision*, **QCM interactif** (clics, score, confettis) et *Corrige mon exercice*.
- Les réponses citent la page du cours utilisée.
- Points d'expérience, niveaux 🌱→🏵️ et série de jours 🔥 pour rendre ça ludique.
- **Un espace perso par prénom** : les discussions, les documents et les points de chacun restent séparés.
- Ta clé reste sur le serveur. Chaque personne a un **quota par jour** et un **budget par mois**.
- Une rubrique **Logo ZAHR en 3D** qui sert de compteur : **on appuie sur le logo** pour voir les questions qui restent aujourd'hui et le budget utilisé ce mois-ci. Le logo suit aussi la souris, on peut changer de thème et télécharger une image PNG.

Modèle : Claude Opus 5.5, avec raisonnement adaptatif. L'option « ✨ Réfléchir plus » le fait raisonner davantage.
Si Opus refuse une demande par erreur, un autre modèle Claude prend le relais automatiquement (paramètre `fallbacks`).

## 1. Lancer l'appli sur ton PC

Il faut [Node.js](https://nodejs.org) version 20 ou plus.

```powershell
npm install
copy .env.example .env
```

Ouvre `.env` et remplis :
- `ANTHROPIC_API_KEY` : ta clé, à créer sur console.anthropic.com > API Keys ;
- `APP_CODE` : un code d'invitation que tu inventes et que tu donnes à tes amis ;
- `MAX_USERS` : le nombre maximum de personnes (4) ;
- `DAILY_QUESTIONS` et `MONTHLY_BUDGET_USD` : les limites par personne.

```powershell
npm start
```

Puis ouvre http://localhost:3000.

**Première connexion de chaque personne :** elle tape son prénom et un code secret qu'elle choisit. L'appli voit que le prénom est nouveau, demande le code d'invitation (`APP_CODE`) et crée son espace. Les fois suivantes, il suffit du prénom et du code secret. Une fois 2 espaces créés, le groupe est complet.

## 2. Mettre en ligne gratuitement

Le site est sur **GitHub Pages** (dossier `public/`) et le serveur est une **fonction Supabase** (`supabase/functions/zahr-etudes/index.ts`), offre gratuite. La clé reste dans Supabase, jamais dans le site.

1. Supabase > *Edge Functions* > *Deploy a new function* > via l'éditeur : nom `zahr-etudes`, colle le contenu de `index.ts`, puis décoche **Verify JWT**.
2. *Edge Functions* > *Secrets* : `ZAHR_ANTHROPIC_API_KEY`, `ZAHR_WORKSPACE_ID`, `ZAHR_APP_CODE` (et `ZAHR_MONTHLY_BUDGET_USD`… si tu veux changer 50 / 100 / 190).
3. Dans `public/config.js`, mets l'adresse de la fonction : `https://<projet>.supabase.co/functions/v1/zahr-etudes`.
4. Envoie sur GitHub : le site se publie tout seul (onglet *Actions*).

Les comptes, discussions et compteurs sont rangés dans un dossier privé `zahr-etudes` du *Storage* Supabase, créé automatiquement.
Une réponse ne peut pas durer plus de 2 min 15 sur l'offre gratuite : au-delà, l'appli demande de découper la question.

### Raccourci sur le téléphone

L'appli s'installe comme une vraie appli, avec l'icône ZAHR et sans barre d'adresse :
- **iPhone (Safari)** : ouvre le lien, bouton Partager, puis *Sur l'écran d'accueil*.
- **Android (Chrome)** : ouvre le lien, menu ⋮, puis *Ajouter à l'écran d'accueil* (ou *Installer l'application*).

Les icônes sont dans `public/`. Pour les refaire : `node tools/make-icons.mjs`.

Render marche aussi, avec un *Persistent Disk* (offre payante). L'offre gratuite efface `data/` à chaque redéploiement.

## 3. Protéger tes 200 $

L'appli a trois plafonds. Le premier atteint bloque les questions :

| Réglage | Valeur | Rôle |
|---|---|---|
| `MONTHLY_BUDGET_USD` | 50 $ | Une personne, par mois |
| `GROUP_MONTHLY_BUDGET_USD` | 100 $ | Tout le groupe, par mois (2 × 50 $) |
| `TOTAL_BUDGET_USD` | 190 $ | Depuis le début, tous mois confondus : garde 10 $ de marge sur tes 200 $ |

Au pire, si les 2 personnes dépensent chacune 50 $ par mois, les 190 $ tiennent presque 2 mois. Après, l'appli bloque tout jusqu'à ce que tu montes `TOTAL_BUDGET_USD` (après une recharge).
Pour changer un budget, modifie la valeur dans le `.env` et redémarre l'appli.

- Sur console.anthropic.com > *Billing*, vérifie que la **recharge automatique est désactivée**. Avec un crédit prépayé, l'API s'arrête alors toute seule à 0 $.
- Le coût de chaque réponse s'affiche en petit sous la réponse. Les compteurs sont visibles en appuyant sur le logo 3D.
- Pour économiser : reste dans la même discussion quand tu poses plusieurs questions sur un même cours. Le PDF est alors mis en cache et relu environ 20 fois moins cher pendant quelques minutes.

## Limites à connaître

- Un PDF peut faire jusqu'à 600 pages. Une discussion tient environ 1 million de tokens, soit plusieurs gros cours. Au-delà, ouvre une nouvelle discussion.
- Les points d'expérience sont gardés dans le navigateur de chaque personne. Ils servent au jeu, pas à la facturation.
