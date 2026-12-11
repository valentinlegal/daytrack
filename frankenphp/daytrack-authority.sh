#!/bin/sh
#
# L'autorité qui signe le certificat de localhost, fabriquée avant Caddy : l'image publiée
# l'appelle depuis docker-entrypoint.sh, le développement depuis compose.yaml.
#
# L'ordinateur qui approuve sa racine n'en accepte que des certificats de serveur pour
# localhost, ses sous-domaines et la boucle locale : la racine et l'intermédiaire sont limités
# à ces noms et à cet usage, et la clé de la racine est détruite une fois l'intermédiaire
# signé. Caddy signe avec l'intermédiaire, sans le renouveler (Caddyfile) : les deux valent
# dix ans.
#
# Celle que Caddy fabrique seul vaut pour tous les sites. Laissée par une version d'avant ou
# une ancienne sauvegarde, elle se supprime avec les certificats qu'elle a signés ; sa racine
# se garde à part, pour qu'on puisse la retirer de son trousseau (README).
#
set -eu
umask 077

authority=/data/daytrack/authority
previous_root=/data/daytrack/previous-root.crt
caddy_authority=/data/caddy/pki/authorities/local

mkdir -p "$(dirname "$authority")"

if [ -d "$caddy_authority" ]; then
    if [ -f "$caddy_authority/root.crt" ] && [ ! -f "$previous_root" ]; then
        cp "$caddy_authority/root.crt" "$previous_root"
    fi
    rm -rf "$caddy_authority" /data/caddy/certificates/local
fi

if [ -f "$authority/intermediate.crt" ]; then
    exit 0
fi

# Fabriquée à côté puis renommée d'un coup : un démarrage interrompu ne laisse jamais une
# autorité à moitié faite, que le suivant croirait prête.
draft="$(mktemp -d "$authority.XXXXXX")"
trap 'rm -rf "$draft"' EXIT

# Le nom « localhost » vaut aussi pour ses sous-domaines : daytrack.localhost en est un.
cat > "$draft/openssl.cnf" <<'CNF'
[req]
distinguished_name = subject
[subject]
[root]
basicConstraints = critical, CA:TRUE, pathlen:1
keyUsage = critical, keyCertSign, cRLSign
extendedKeyUsage = serverAuth
subjectKeyIdentifier = hash
nameConstraints = critical, permitted;DNS:localhost, permitted;IP:127.0.0.0/255.0.0.0, permitted;IP:::1/ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff
[intermediate]
basicConstraints = critical, CA:TRUE, pathlen:0
keyUsage = critical, keyCertSign, cRLSign
extendedKeyUsage = serverAuth
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid:always
nameConstraints = critical, permitted;DNS:localhost, permitted;IP:127.0.0.0/255.0.0.0, permitted;IP:::1/ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff
CNF

openssl req -x509 -new -config "$draft/openssl.cnf" -extensions root \
    -newkey ec -pkeyopt ec_paramgen_curve:P-256 -noenc -keyout "$draft/root.key" \
    -subj '/CN=DayTrack' -days 3650 -out "$draft/root.crt"
openssl req -x509 -new -config "$draft/openssl.cnf" -extensions intermediate \
    -newkey ec -pkeyopt ec_paramgen_curve:P-256 -noenc -keyout "$draft/intermediate.key" \
    -CA "$draft/root.crt" -CAkey "$draft/root.key" \
    -subj '/CN=DayTrack intermediate' -days 3649 -out "$draft/intermediate.crt"
rm "$draft/root.key" "$draft/openssl.cnf"

mv "$draft" "$authority"
