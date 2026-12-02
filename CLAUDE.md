# Projektszabályok

## Örök szabály: minden törölhető a `pov` mappával
A felhasználó kérése: ha törölni akarja, a `pov` mappa törlésével minden eltűnjön,
amit a projekthez csináltunk, és a gépén ne maradjon semmi maradandó.

- Az app minden fájlt (`.env`, `data/`, cache, log, feltöltött képek) a projekt mappáján
  belül tároljon. Az útvonalakat a projekt gyökeréhez képest kell feloldani, ne a
  munkakönyvtárhoz (`process.cwd()`).
- Ne javasolj globális telepítést (`npm install -g`, rendszerszintű szolgáltatás,
  ütemezett feladat, registry-bejegyzés, környezeti változó tartós beállítása),
  hacsak a felhasználó kifejezetten nem kéri. Ha valami elkerülhetetlenül a mappán kívül
  marad, előre mondd meg, és írd be a README „Teljes eltávolítás” részébe.
- A felhasználó Windowst használ (PowerShell).
