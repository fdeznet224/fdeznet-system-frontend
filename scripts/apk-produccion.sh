#!/bin/bash
# Publica una versión nueva de la app del técnico: las apps instaladas la
# ofrecen al abrir ("Nueva versión de la app" → Actualizar).
# Uso: scripts/apk-produccion.sh 2.135.0 "Qué trae esta versión"
# Solo hace falta cuando cambia lo nativo (android/ o un componente nativo);
# lo demás llega solo porque la app carga fdezpay.com.
set -e
cd "$(dirname "$0")/.."
VERSION=${1:?Falta la versión, p. ej. 2.135.0}
NOTAS=${2:-Mejoras y correcciones.}
IFS=. read -r MA MI PA <<< "$VERSION"
CODIGO=$((MA * 1000000 + MI * 1000 + PA))
VPS=${VPS:-root@195.26.241.105}
LLAVE=${LLAVE:-$HOME/.ssh/id_ed25519_fdeznet_vps}
export JAVA_HOME=${JAVA_HOME_ANDROID:-/opt/android-studio/jbr} ANDROID_HOME=${ANDROID_HOME:-$HOME/Android/Sdk}

sed -i "s/versionCode [0-9]*/versionCode $CODIGO/; s/versionName \"[^\"]*\"/versionName \"$VERSION\"/" android/app/build.gradle
unset CAP_URL
npm run build >/dev/null
npx cap sync android >/dev/null
(cd android && ./gradlew assembleDebug -q)
APK=android/app/build/outputs/apk/debug/app-debug.apk
cp "$APK" "$HOME/FdezNet-Tecnico-$VERSION.apk"

python3 -c 'import json,sys; print(json.dumps({"version_code": int(sys.argv[1]), "version": sys.argv[2], "notas": sys.argv[3]}, ensure_ascii=False))' \
  "$CODIGO" "$VERSION" "$NOTAS" > /tmp/version-app-tecnico.json
ssh -i "$LLAVE" "$VPS" 'install -d -o fdeznet -g fdeznet /var/lib/fdeznet/app-tecnico'
scp -q -i "$LLAVE" "$APK" "$VPS:/var/lib/fdeznet/app-tecnico/FdezNet-Tecnico.apk.nuevo"
scp -q -i "$LLAVE" /tmp/version-app-tecnico.json "$VPS:/var/lib/fdeznet/app-tecnico/version.json.nuevo"
# Primero el APK y luego la versión: nadie ve la versión nueva sin su APK.
ssh -i "$LLAVE" "$VPS" 'cd /var/lib/fdeznet/app-tecnico && mv FdezNet-Tecnico.apk.nuevo FdezNet-Tecnico.apk && mv version.json.nuevo version.json && chown fdeznet:fdeznet *'
rm -f /tmp/version-app-tecnico.json
echo "App $VERSION ($CODIGO) publicada; copia en ~/FdezNet-Tecnico-$VERSION.apk"
