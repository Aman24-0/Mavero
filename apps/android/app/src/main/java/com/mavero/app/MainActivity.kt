package com.mavero.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import com.mavero.app.ui.MaveroApp
import com.mavero.app.ui.theme.MaveroTheme
import dagger.hilt.android.AndroidEntryPoint

/**
 * Single-activity host. Edge-to-edge is enabled here (the app draws behind
 * system bars on every form factor, including TV).
 */
@AndroidEntryPoint
class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            MaveroTheme {
                MaveroApp()
            }
        }
    }
}
