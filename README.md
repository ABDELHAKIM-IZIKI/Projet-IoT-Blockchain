# TRACE - Traçabilité de pièces industrielles (blockchain légère + IoT)
 
## Prototype du scanner
 
![Prototype du scanner TRACE](images/prototype.png)

## Matériel utilisé
![Matériel du prototype](images/materiel.png)

## Architecture générale du projet TRACE
 
![Architecture générale du projet TRACE](images/TRACE-architecture-generale.png)
 
## Structure des fichiers
 
```
db/            Schéma PostgreSQL + données de démo (blockchain stockée en JSONB, 5 tx par bloc)
mosquitto/     Configuration du broker MQTT (TLS, login + ACL)
blockchain/    Python : service MQTT + vérification HMAC + blockchain + petite API HTTP (vérification / changement de statut)
backend/       API REST Node.js (Express), JWT, rôles : admin / usine / usine_technicien / transport / client
frontend/      Tableau de bord React (Vite)
esp32/         Firmware Arduino
scripts/       Génération des certificats TLS + données de démo
images/        Images du README et aussi du projet
```
 
## Installation du projet
 
### 1. Créer les utilisateurs MQTT
 
Depuis le dossier du projet (PowerShell) :
```powershell
docker run --rm -v "${PWD}/mosquitto:/mosquitto/config" eclipse-mosquitto:2 sh -c "touch /mosquitto/config/passwd && mosquitto_passwd -b /mosquitto/config/passwd server server_pw && mosquitto_passwd -b /mosquitto/config/passwd esp32 esp32_pw"
```
(Linux/Mac : remplacer `${PWD}` par `$(pwd)`.)
 
### 2. Générer les certificats TLS
 
Donner l'adresse IP du PC qui exécute Docker :
```powershell
powershell -ExecutionPolicy Bypass -File scripts\generate-mqtt-certs.ps1 192.168.110.235
```
Les fichiers sont créés dans `mosquitto/tls/`.
 
**Pour que cela fonctionne, il faut copier le contenu de `ca.crt` dans `esp32/trace_esp32/config.h`**, dans `MQTT_ROOT_CA` :
```cpp
static const char MQTT_ROOT_CA[] = R"EOF(-----BEGIN CERTIFICATE-----
...contenu de ca.crt...
-----END CERTIFICATE-----
)EOF";
```
Le service Python lit `mosquitto/tls/ca.crt` tout seul. Si l'adresse IP du PC change, il faut régénérer les certificats et recopier le nouveau `ca.crt`.
 
### 3. Démarrer PostgreSQL + Mosquitto (Docker)
 
Copier les fichiers `.env` et les remplir (`MQTT_PASS`, `INTERNAL_KEY` identique dans les deux fichiers, `JWT_SECRET`, `ADMIN_PASSWORD`) :
```powershell
Copy-Item blockchain\.env.example blockchain\.env
Copy-Item backend\.env.example backend\.env
```
Puis :
```
docker compose up -d
```
Le schéma et les données de démo se chargent automatiquement au premier démarrage. Pour repartir de zéro : `docker compose down -v`.
 
Utilisateurs de la base : `trace_admin` (propriétaire), `trace_blockchain` (service Python, l'utilisateur des « modes »), `trace_api` (API Node ; elle ne peut ni lire les secrets HMAC, ni modifier les blocs ou le détenteur d'un tag).
 
Si vous avez déjà une ancienne base, appliquer les fichiers de `db/migrations/` dans l'ordre (001, 002, 003).
 
### Dépannage : pas de réponse du serveur
 
Deux brokers MQTT (Mosquitto Windows et Docker) utilisent le même port (8883 / 1883) : Python et l'ESP32 ne peuvent donc jamais se connecter. Il faut désactiver le service Windows et garder Docker.
 
À exécuter dans un PowerShell administrateur :
```powershell
    netstat -ano | findstr :8883
    Stop-Service mosquitto
    Set-Service mosquitto -StartupType Disabled

    docker compose restart mosquitto
<<<<<<< HEAD
=======
     
>>>>>>> a8d9fba (update readme file)

    docker compose restart mosquitto
```
 
Un seul processus doit rester sur le port. Ensuite, relancer `python main.py`.
 
### 4. Service Python blockchain
```
cd blockchain
python -m venv venv
venv\Scripts\activate
pip install -r requirements.txt
python main.py
```
 
### 5. API Node.js
```
cd backend
npm install
npm start
```
Au premier démarrage, l'utilisateur **admin** est créé avec le mot de passe `ADMIN_PASSWORD` du fichier `.env`.
 
### 6. Tableau de bord React
```
cd frontend
npm install
npm run dev
```
(En cas d'erreur de dépendances : `npm install --legacy-peer-deps`.)
 
Ouvrir http://localhost:5173
 
### 7. ESP32
1. Bibliothèques Arduino : **MFRC522**, **LiquidCrystal_I2C**, **PubSubClient**.
2. Modifier `esp32/trace_esp32/config.h` : nom et mot de passe du Wi-Fi, `MQTT_HOST` = adresse IP locale du PC qui exécute Docker (ouvrir le port 8883 dans le pare-feu Windows), `MQTT_PASS`, et `MQTT_ROOT_CA` (contenu de `ca.crt`, voir l'étape 2).
3. Téléverser `trace_esp32.ino` (carte : ESP32 Dev Module).
 
## Règles implémentées
| Mode ESP32 | Action du menu | Transaction blockchain | Résultat sur le tag |
|---|---|---|---|
| tous | Read tag | aucune (lecture seule) | affiche l'UID, le nom, le statut et le détenteur |
| USINE_STOCK | Assign | `STOCK_IN` | détenteur = USINE_STOCK ; statut EN_MAINTENANCE -> FONCTION ; un tag retourné est libéré de sa commande |
| USINE_STOCK | Overwrite tag | aucune | écrit un UID aléatoire libre sur une carte réinscriptible |
| USINE_TECH | Assign | `MAINTENANCE_IN` | détenteur = TECHNICIEN, statut = EN_MAINTENANCE |
| TRANSPORT_x | Assign | `PICKUP` | détenteur = TRANSPORT_x. Seulement si le tag est réservé pour une commande APPROVED/IN_TRANSIT et que son statut est FONCTION |
| TRANSPORT_x | Delivery | `DELIVERY` | détenteur = CLIENT. Seulement si ce transport détient le tag. Commande = DELIVERED quand tous ses tags sont livrés |
| (tableau de bord) | changement de statut | `STATUS_CHANGE` | FONCTION / PAS_FONCTION / EN_MAINTENANCE (impossible une fois le tag chez le client) |
 
Chaque transaction : `type, from, to, time, uid, uid_esp, price, tag_status, sig`. Prix = prix de la pièce dans le catalogue.
Bloc = `index, time, hash, previousHash, transactions` (5 transactions). Hash = SHA-256 du JSON canonique.
 
## Sécurité
- HMAC-SHA256 par mode : texte signé = `mode_id|esp_id|uid|action|counter|ts`.
- Anti-rejeu : compteur strictement croissant par mode (sauvegardé dans la mémoire flash de l'ESP32) + fenêtre de temps de 120 s (NTP).
- MQTT : TLS (port 8883) + login + ACL (l'ESP32 peut seulement publier les scans et lire les acquittements). Le port 1883 (sans TLS) est temporaire, pour les tests : le supprimer de `mosquitto.conf` avant une utilisation réelle.
- Table `blocks` : un trigger interdit UPDATE et DELETE ; les utilisateurs applicatifs ont seulement SELECT et INSERT.
 
