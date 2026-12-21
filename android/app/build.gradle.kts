import java.io.FileInputStream
import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val keystorePropertiesFile = rootProject.file("keystore.properties")
val keystoreProperties = Properties()
if (keystorePropertiesFile.exists()) {
    FileInputStream(keystorePropertiesFile).use { keystoreProperties.load(it) }
}

val appUrl: String = (
    project.findProperty("GRAM_SEVA_APP_URL") as String?
        ?: System.getenv("GRAM_SEVA_APP_URL")
        ?: System.getenv("APP_URL")
        ?: "https://ais-pre-6itse2nbwhmhtjkwvve7u7-350251390578.asia-southeast1.run.app"
).trim().trimEnd('/')

android {
    namespace = "in.gov.gramseva.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "in.gov.gramseva.app"
        minSdk = 24
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"

        buildConfigField("String", "APP_URL", "\"$appUrl\"")
    }

    signingConfigs {
        create("release") {
            val envStore = System.getenv("ANDROID_KEYSTORE_PATH")
            val propStore = keystoreProperties.getProperty("storeFile")
            val resolvedStorePath = envStore ?: propStore
            if (!resolvedStorePath.isNullOrBlank()) {
                val candidate = file(resolvedStorePath)
                storeFile = if (candidate.exists()) candidate else rootProject.file(resolvedStorePath)
                storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
                    ?: keystoreProperties.getProperty("storePassword")
                keyAlias = System.getenv("ANDROID_KEY_ALIAS")
                    ?: keystoreProperties.getProperty("keyAlias")
                keyPassword = System.getenv("ANDROID_KEY_PASSWORD")
                    ?: keystoreProperties.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            val releaseConfig = signingConfigs.getByName("release")
            if (releaseConfig.storeFile != null) {
                signingConfig = releaseConfig
            }
        }
        debug {
            applicationIdSuffix = ".debug"
            versionNameSuffix = "-debug"
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        buildConfig = true
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.swiperefreshlayout:swiperefreshlayout:1.1.0")
    implementation(platform("com.google.firebase:firebase-bom:33.7.0"))
    implementation("com.google.firebase:firebase-messaging-ktx")
}

// Apply Firebase Google Services plugin automatically when google-services.json is supplied
if (file("google-services.json").exists()) {
    apply(plugin = "com.google.gms.google-services")
}
