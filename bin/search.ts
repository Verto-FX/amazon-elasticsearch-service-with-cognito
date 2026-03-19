#!/usr/bin/env node
import 'source-map-support/register';
import * as cdk from 'aws-cdk-lib';
import { SearchStack } from '../lib/search-stack';

export const app = new cdk.App();
new SearchStack(app, 'searchStack');
