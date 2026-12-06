# Gašenje posle događaja

Gasi kaludev. Svaki korak tek kad prethodni prođe. Ako bilo šta padne, stani: tvoji servisi i dalje rade, jer se tuđe ne menja dok kandidat nije proveren.

Na laptopu, poslednja kopija podataka:

```bash
node deploy/pull-backup.mjs
```

Na serveru, iz Caddyfile-a se uklanja samo naš blok. Kandidat se proverava pre nego što zameni fajl koji Caddy koristi:

```bash
cd /srv/hakaton
F=/root/AutoServisX/infra/Caddyfile
C=autoservisx-prod-caddy-1
cp -p $F Caddyfile.before-teardown                      # tačno ono što sada radi
sed '/^# hakaton, task 03/,/^}/d' $F > Caddyfile.candidate
diff Caddyfile.before-teardown Caddyfile.candidate      # mora: samo naš blok i jedan prazan red
docker exec -i $C caddy validate --config /dev/stdin --adapter caddyfile < Caddyfile.candidate
cat Caddyfile.candidate > $F                            # na mestu: fajl je montiran pojedinačno
md5sum $F; docker exec $C md5sum /etc/caddy/Caddyfile   # isti zbir
docker exec $C caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
```

Na laptopu `node deploy/check-existing.mjs`. Ako `reload` ili ta provera padne, vrati tačno ono što je radilo:

```bash
cat /srv/hakaton/Caddyfile.before-teardown > /root/AutoServisX/infra/Caddyfile
docker exec autoservisx-prod-caddy-1 caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
```

Tek kad provera prođe, na serveru:

```bash
docker network disconnect hakaton-edge autoservisx-prod-caddy-1
cd /srv/hakaton && TAG=x docker compose down          # volumen hakaton-data ostaje
```

U Cloudflare-u obriši DNS zapis `hakaton`. Na laptopu ponovo `node deploy/check-existing.mjs`.

Ostaje na serveru dok ne odlučiš drugačije: volumen `hakaton-data`, folder `/srv/hakaton` sa kopijama, image-i `hakaton-game:*`. Brišu se samo po imenu: `docker volume rm hakaton-data`, `docker image rm hakaton-game:<oznaka>`, `rm -rf /srv/hakaton`.
