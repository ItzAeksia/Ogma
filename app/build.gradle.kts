plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "io.github.itzaeksia.ogma"
    compileSdk = 36

    defaultConfig {
        applicationId = "io.github.itzaeksia.ogma"
        minSdk = 26
        targetSdk = 36
        versionCode = 3
        versionName = "1.2.0"
    }

    // Set by the build workflow. Without them the release is left unsigned.
    val keystore = System.getenv("OGMA_KEYSTORE")
    signingConfigs {
        if (keystore != null) create("release") {
            storeFile = file(keystore)
            storePassword = System.getenv("KEYSTORE_PASSWORD")
            keyAlias = System.getenv("KEY_ALIAS")
            keyPassword = System.getenv("KEY_PASSWORD")
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.findByName("release")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    lint { abortOnError = false }
    // Keeps Google's encrypted dependency list out of the APK, as F-Droid asks.
    dependenciesInfo {
        includeInApk = false
        includeInBundle = false
    }
}

kotlin {
    compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) }
}

// The interface has to be bundled first: cd web && npm ci && npm run build
val checkInterface by tasks.registering {
    val page = file("src/main/assets/www/index.html")
    doLast { check(page.exists()) { "Build the interface first: cd web && npm ci && npm run build" } }
}
tasks.named("preBuild") { dependsOn(checkInterface) }
