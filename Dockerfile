# Sans ligne « syntax » en tête : ce fichier se lit avec l'analyseur du BuildKit qui le
# construit, figé avec lui, plutôt qu'avec une image tirée à chaque construction.

# Étage commun : FrankenPHP et PHP 8.5, rien d'autre.
#
# Toutes les extensions dont DayTrack a besoin y sont déjà — pdo_sqlite, sodium,
# mbstring, ctype, iconv, OPcache — : la production n'en installe aucune, et pèse
# ce que pèse cette base.
#
# Épinglée par empreinte : deux constructions à un mois d'écart donnent alors exactement
# le même PHP. L'étiquette, mouvante, n'est là que pour nommer la version : Docker tire
# l'empreinte. Les deux se remontent ensemble, volontairement, par un commit comme un
# autre. L'empreinte est celle de la liste multi-architecture : les deux architectures
# tirent la même version.
FROM dunglas/frankenphp:1.14.1-php8.5-alpine@sha256:c249f279255f4d49742e4cce05e0b6e47e09e4df6ff4beaf593d0e7d28c7a61c AS base

WORKDIR /app

COPY --link frankenphp/Caddyfile /etc/frankenphp/Caddyfile
COPY --link frankenphp/conf.d/10-app.ini $PHP_INI_DIR/conf.d/

# Le contrôle de FrankenPHP, à un essai par seconde au démarrage : sinon le premier attend 30 s, et
# « up --wait » avec lui. Dans l'image publiée, Caddy ne démarre qu'une fois la base à jour.
HEALTHCHECK --start-period=1m --start-interval=1s CMD curl -f http://localhost:2019/metrics || exit 1


# Composer, figé par son empreinte comme les images : il écrit vendor/, qui part dans l'image
# publiée. Les étages qui installent les paquets PHP n'en prennent que le binaire.
FROM composer/composer:2.11.3-bin@sha256:2990de2e55e336422625cdac47b76dcf66a19e5b624d9c8b2f2c30a016242a58 AS composer


# Étage de développement : l'étage commun, plus le confort qui n'a rien à faire en
# production. Le code est monté depuis le poste au lieu d'être copié.
FROM base AS dev

# « bash » : l'image est Alpine, et « docker compose exec app bash » — la première
# chose qu'on tape pour aller voir — échoue sans lui.
RUN apk add --no-cache bash \
 && mv "$PHP_INI_DIR/php.ini-development" "$PHP_INI_DIR/php.ini"
COPY --link --from=composer /composer /usr/local/bin/composer

# Composer tourne en administrateur dans ce conteneur, et c'est voulu : le code
# appartient au poste, monté tel quel.
ENV COMPOSER_ALLOW_SUPERUSER=1

# La ligne de commande a droit à 1 Go, contre 128 Mo par défaut : c'est là que
# tournent l'analyse statique et les tests, et l'analyse plante dès que son cache
# est froid. « php-cli.ini » et non « conf.d » : PHP ne lit ce fichier que pour la
# ligne de commande, et les pages gardent 128 Mo, comme en production, pour qu'une
# page trop gourmande casse ici avant de casser chez un utilisateur. Il remplace
# « php.ini » pour la ligne de commande : ce qu'il ne redit pas reprend la valeur
# par défaut de PHP, pas celle du développement.
RUN cp "$PHP_INI_DIR/php.ini" "$PHP_INI_DIR/php-cli.ini" \
 && printf '\nmemory_limit = 1G\n' >> "$PHP_INI_DIR/php-cli.ini"


# Les dépendances PHP de production et le cache de Symfony, construits à part :
# Composer sert ici et ne va pas plus loin.
FROM base AS vendor

COPY --link --from=composer /composer /usr/local/bin/composer

ENV APP_ENV=prod \
    APP_DEBUG=0

# Les dépendances d'abord : cette couche n'est reconstruite que si
# composer.json ou composer.lock changent.
COPY --link composer.json composer.lock symfony.lock .env ./
RUN composer install --no-dev --no-scripts --no-autoloader \
        --prefer-dist --no-progress --no-interaction

# Puis le code, dossier par dossier : seul ce qui sert à faire tourner l'application
# entre. Les sources du navigateur restent dehors, seule leur compilation entre plus
# bas. Le Jira simulé, les tests et l'outillage sont en plus écartés par
# .dockerignore : deux barrières plutôt qu'une.
COPY --link bin/console bin/
COPY --link config/ config/
COPY --link migrations/ migrations/
COPY --link public/ public/
COPY --link src/ src/
COPY --link templates/ templates/
COPY --link version.txt LICENSE ./

RUN composer dump-autoload --classmap-authoritative --no-dev \
 && composer dump-env prod \
 && php bin/console cache:warmup --no-interaction


# Node, figé ici seul, comme PHP plus haut : le service « node » du développement
# (compose.yaml) part de cet étage. Debian plutôt qu'Alpine : les modules natifs qu'il
# installe servent aussi au conteneur de Playwright, qui est un Ubuntu, et ceux de la
# compilation (Tailwind, Lightning CSS) sont les mêmes qu'en développement.
FROM node:24.23.0-trixie@sha256:7d914ef53d195fe50cf52f47cf5c3db456b81979a83ebee005f89c88ec2a63e6 AS node


# Les fichiers du navigateur, compilés à part : Node sert ici et ne va pas plus loin.
FROM node AS assets

WORKDIR /app

COPY --link package.json package-lock.json .npmrc ./
RUN npm ci

COPY --link webpack.config.js tsconfig.json postcss.config.js version.txt ./
COPY --link assets/ assets/
RUN npm run build


# L'image publiée : l'étage commun, le code, ses dépendances de production et les
# fichiers du navigateur déjà compilés. Ni Composer, ni Node, ni outil de test.
FROM base AS prod

ENV APP_ENV=prod \
    APP_DEBUG=0

RUN mv "$PHP_INI_DIR/php.ini-production" "$PHP_INI_DIR/php.ini"

# L'utilisateur 33 est celui qui écrivait la base de la v1 : sa base vit dans le
# même volume, et la v2 doit pouvoir y écrire sans qu'on touche à ses droits. Il ne
# porte pas de nom ici, et n'en a pas besoin. Il ouvre les ports 80 et 443 sans être
# administrateur : l'image de FrankenPHP a déjà donné cette seule capacité au
# programme. La redonner ici recopierait ses 54 Mo dans une couche de plus.
#
# Le code reste au superutilisateur, en lecture seule pour l'application : seuls
# var/ (le cache) et db/ (la base) lui appartiennent.
COPY --link --from=vendor /app /app
COPY --link --from=assets /app/public/build /app/public/build
COPY --link --chmod=755 frankenphp/docker-entrypoint.sh /usr/local/bin/daytrack-entrypoint
COPY --link --chmod=755 frankenphp/daytrack-authority.sh /usr/local/bin/daytrack-authority

RUN mkdir -p /app/db /data/caddy /config/caddy \
 && chown -R 33:33 /app/var /app/db /data /config

USER 33:33

# La base, et l'autorité locale qui signe le certificat : une installation qui ne
# monterait pas /data en refabriquerait une à chaque mise à jour, et le navigateur
# redemanderait d'approuver le certificat.
VOLUME /app/db /data
EXPOSE 80 443

# La base à jour avant de servir : les migrations, puis la reprise de la v1. Changer
# le point d'entrée oublie la commande de l'étage commun : elle se redit, telle quelle.
ENTRYPOINT ["daytrack-entrypoint"]
CMD ["--config", "/etc/frankenphp/Caddyfile", "--adapter", "caddyfile"]
