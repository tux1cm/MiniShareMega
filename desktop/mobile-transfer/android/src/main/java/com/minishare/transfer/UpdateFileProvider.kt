package com.minishare.transfer

import androidx.core.content.FileProvider

// Separate class prevents manifest merging with Tauri's own FileProvider.
class UpdateFileProvider : FileProvider()
