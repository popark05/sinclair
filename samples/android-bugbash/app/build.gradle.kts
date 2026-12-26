// 결함 심은 샘플 상점(spec 0003 티켓 08). 한 소스에서 두 판: 결함판(기본) / 수정판(-Pfixed=true). 같은 applicationId 라 덮어 설치하면 "고친 빌드" 가 된다.
plugins {
    id("com.android.application")
}

val fixed = (findProperty("fixed") as String?) == "true"

android {
    namespace = "io.sinclair.sample.shop"
    compileSdk {
        version = release(36) { minorApiLevel = 1 }
    }

    defaultConfig {
        applicationId = "io.sinclair.sample.shop"
        minSdk = 26
        targetSdk = 34 // 35 이상은 화면 끝까지 그려져(Android 15+) 제목 표시줄이 첫 줄을 덮는다. 심은 결함이 아니라 측정을 막는다
        versionCode = if (fixed) 2 else 1
        versionName = if (fixed) "1.0-fixed" else "1.0-defects"
        buildConfigField("boolean", "FIXED", fixed.toString())
    }

    buildFeatures { buildConfig = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_11
        targetCompatibility = JavaVersion.VERSION_11
    }
}

dependencies {
    // 외부 의존성 없음(헬퍼 APK 와 같다): 오프라인 빌드, 작은 APK.
}
