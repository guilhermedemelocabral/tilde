import java.io.File
import java.io.FileInputStream
import java.util.Properties
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Chave de release fica fora do repositório: %USERPROFILE%\.pier. Sem esses arquivos
// o build de release sai sem assinatura e o debug não precisa de nada.
val pierHome = File(System.getProperty("user.home"), ".pier")
val releaseStore = File(pierHome, "release.jks")
val releaseProps = File(pierHome, "release.properties")
val hasReleaseSigning = releaseStore.isFile && releaseProps.isFile

// Pasta de build fora do repositório e de pastas sincronizadas com a nuvem: scripts/build-apk.ps1 sempre
// passa -PpierBuildDir, com uma pasta em %USERPROFILE%\.pier\build. Sem a propriedade, a pasta de build
// é a padrão, android/app/build, dentro do repositório.
providers.gradleProperty("pierBuildDir").orNull?.let { dir ->
    layout.buildDirectory.set(file(dir))
}

// Assets do perfil pessoal fora do repositório e de pastas sincronizadas com a nuvem:
// scripts/build-apk.ps1 passa -PpierPessoalAssetsDir=%USERPROFILE%\.pier\pessoal-assets.
val pessoalAssetsDir = providers.gradleProperty("pierPessoalAssetsDir").orNull?.takeIf { it.isNotBlank() }

android {
    namespace = "app.tilde"
    compileSdk = 35

    defaultConfig {
        applicationId = "app.tilde"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "0.1.0"
    }

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlin {
        compilerOptions {
            jvmTarget.set(JvmTarget.JVM_17)
        }
    }

    // O motor é um executável Go em jniLibs/<abi>/libpier.so. Precisa estar extraído
    // em nativeLibraryDir como arquivo, para o ProcessBuilder conseguir executá-lo.
    packaging {
        jniLibs {
            useLegacyPackaging = true
        }
    }

    if (hasReleaseSigning) {
        signingConfigs {
            create("release") {
                val p = Properties()
                FileInputStream(releaseProps).use { p.load(it) }
                storeFile = releaseStore
                storePassword = p.getProperty("storePassword")
                keyAlias = p.getProperty("keyAlias")
                keyPassword = p.getProperty("keyPassword")
            }
        }
    }

    // Duas versões do mesmo código: genérica (sem seed) e pessoal (com o seed e a chave vindos de
    // -PpierPessoalAssetsDir fora do repositório e do git, passados pelo scripts/build-apk.ps1).
    flavorDimensions += "perfil"
    productFlavors {
        create("generico") {
            dimension = "perfil"
        }
        create("pessoal") {
            dimension = "perfil"
            applicationIdSuffix = ".pessoal"
            resValue("string", "app_name", "Pier (pessoal)")
        }
    }

    if (pessoalAssetsDir != null) {
        sourceSets.getByName("pessoal").assets.srcDirs(file(pessoalAssetsDir))
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            isDebuggable = false
            if (hasReleaseSigning) {
                signingConfig = signingConfigs.getByName("release")
            }
        }
    }
}

dependencies {
    // 1.16.0 é a última com minCompileSdk 35 (AAR metadata); 1.17+ exige compileSdk 36.
    implementation("androidx.core:core:1.16.0")
    // ComponentActivity para o seletor de arquivos (registerForActivityResult). 1.10.1 é a última
    // com minCompileSdk 35 (aar-metadata), o mesmo compileSdk do projeto.
    implementation("androidx.activity:activity:1.10.1")
}
