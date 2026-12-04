package app.metafoco.android

import android.os.Bundle
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(MetaNativePlugin::class.java)
        super.onCreate(savedInstanceState)
    }
}
